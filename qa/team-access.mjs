import assert from "node:assert/strict";
import path from "node:path";
import { chromium } from "playwright";
import { expectViews, expectHome, openWorkspace } from "./workspaces.mjs";

const base = process.env.QA_BASE_URL;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base) || new URL(base).port === "3000")
  throw new Error("Use the temporary browser QA server.");
const browser = await chromium.launch({ headless:true, channel:process.env.PDC_BROWSER_CHANNEL || undefined });
const out = process.env.QA_OUTPUT_DIR;
const errors = [];
const login = async (role, email, password) => {
  const page = await browser.newPage({ viewport:{width:1171,height:820} });
  page.setDefaultTimeout(9000);
  page.on("pageerror",err=>errors.push(err.message));
  page.on("response",res=>{
    const url = new URL(res.url());
    if(url.pathname.startsWith("/api/") && res.status()>=400 && !(url.pathname==="/api/state" && res.status()===401))
      errors.push(url.pathname+" "+res.status());
  });
  await page.goto(base+"/#login-"+role);
  await page.locator("body:not(.auth-pending) #loginEmail").waitFor();
  assert.equal(await page.locator("#loginRole").inputValue(),role);
  if(role==="coach") await page.screenshot({path:path.join(out,"coach-login.png")});
  await page.locator("#loginEmail").fill(email);
  await page.locator("#loginPassword").fill(password);
  await page.locator("#loginForm [type=submit]").click();
  await page.locator("body.is-authenticated").waitFor().catch(async err=>{
    console.error(role,errors,await page.locator("#toast").textContent());
    throw err;
  });
  return page;
};
const password = "PDCqa-Test-Only";
const email = "team-coach@example.com";
try {
  const admin = await login("admin","qa-admin@example.com","QaTest12345");
  const api=admin.context().request;
  const today=(await (await api.get(base+"/api/monitor")).json()).today;
  const clients=["Asha Patel","Diya Shah"].map((name,i)=>({
    id:"team-preview-"+i,name:name+" (Demo)", phone:"999000123"+i, status:"Active", startDate:today,
    planMonths:3,serviceAmount:12000,receivedAmount:9000,paymentMode:"UPI",
  }));
  assert.equal((await api.put(base+"/api/clients",{data:{clients,deleted:[]}})).status(),200);
  await expectHome(admin);
  await openWorkspace(admin,"operations");
  await admin.locator('[data-view="view-team"]').click();
  await admin.locator('[data-crm="new-user"]').click();
  const dialog=admin.locator("#crmDialog");
  const save = async () => {
    await dialog.locator("[type=submit]").click();
    await dialog.waitFor({state:"hidden"});
  };
  await dialog.locator("[name=role]").selectOption("coach");
  await dialog.locator("[name=name]").fill("Kavya Shah (Demo)");
  await dialog.locator("[name=email]").fill(email);
  for(const k of ["reports","team","ai"])
    await dialog.locator('input[value="monitor-'+k+'"]').uncheck();
  await dialog.screenshot({path:path.join(out,"coach-setup.png")});
  await dialog.locator("[name=password]").fill(password);
  await save();
  const member=admin.locator("#view-team tbody tr").filter({hasText:email});
  await member.locator("[data-crm=assign-clients]").click();
  await dialog.locator("#coachSearch").fill(" (Demo)");
  await dialog.getByRole("checkbox",{name:clients[0].name, exact:true}).check();
  await dialog.screenshot({path:path.join(out,"coach-assignment.png")});
  await save();
  await member.locator("[data-crm=assign-clients]").filter({hasText:"1"}).waitFor();
  await member.locator("[data-crm=permissions]").click();
  assert.equal(await dialog.locator('[value="monitor-reports"]').isChecked(),false);
  await dialog.locator('[value="monitor-pending"]').uncheck();
  await dialog.screenshot({path:path.join(out,"coach-permissions.png")});
  await save();
  await member.getByText("5 of 10 pages").waitFor();
  const state=await (await api.get(base+"/api/state")).json();
  const coachId=state.users.find(person=>person.email===email).id;
  const patchPages=(id,pages)=>api.patch(base+"/api/users/"+id,{data:{pages}});
  assert.equal((await patchPages(state.user.id,["monitor"])).status(),403);
  for(const pages of [[], ["monitor","payments"], ["monitor-food"]])
    assert.equal((await patchPages(coachId,pages)).status(),400);
  const wrongRole=await browser.newContext();
  assert.equal((await wrongRole.request.post(base+"/api/auth/login",{data:{email,password,role:"admin"}})).status(),401);
  assert.equal((await wrongRole.request.get(base+"/api/state")).status(),401);
  await wrongRole.close();
  const coach = await login("coach",email,password);
  await coach.locator("#view-monitor.active .mon-matrix").waitFor();
  await expectViews(coach,["monitor"]);
  const list = coach.locator(".mon-matrix tbody tr");
  assert.equal(await list.count(),1);
  assert.match(await list.innerText(),/Asha Patel/);
  assert.doesNotMatch(await coach.locator("body").innerText(), /Diya Shah|Ask PDC AI|Pause \/ Stop|Profile & link/);
  assert.deepEqual(await coach.locator("[data-mon-tab]").evaluateAll(nodes=>nodes.map(n=>n.dataset.monTab)),
    ["live","food","feedback","weekly","progress"]);
  await coach.locator("#view-monitor:not([aria-busy]) .mon-matrix").waitFor();
  await coach.screenshot({path:path.join(out,"coach-view.png"),fullPage:true,animations:"disabled"});
  await coach.goto(base+"/#view-team");
  await expectHome(coach,["operations"]);
  assert.equal(await coach.locator("#view-team tbody tr").count(),0);
  for (const [role,key] of [["salesperson","crm"],["finance","payments"]]) {
    const testEmail="team-"+role+"@example.com";
    const res=await api.post(base+"/api/users",{data:{name:"Demo "+role,email:testEmail,password,role,pages:[key]}});
    assert.equal(res.status(),201);
    const page=await login(role,testEmail,password);
    await page.locator("#view-"+key+".active").waitFor();
    await expectViews(page,[key]);
    if(role==="finance") {
      assert.equal(await page.locator('[data-action="installments"]:visible').count(),0);
      const finance=page.context().request;
      const state=await (await finance.get(base+"/api/state")).json();
      assert.deepEqual(state.user.pages,["payments"]);
      assert.ok(state.clients.length>=2);
      assert.ok(state.clients.every(c=>!["phone","notes","meetings","payments","weight"].some(k=>k in c)));
      assert.ok(state.clients.every(c=>Array.isArray(c.collectionEntries)));
      assert.match(await page.locator(".collection-panel").filter({hasText:"Online payments"}).innerText(), /UPI/);
      assert.equal((await finance.post(base+"/api/finance/installment",{data:{}})).status(),403);
      assert.equal((await finance.get(base+"/api/monitor")).status(),403);
      assert.equal((await finance.get(base+"/api/coach-assignments")).status(),403);
    }
  }
  assert.deepEqual(errors,[]);
  console.log("PASS: Team assignment, role login links, saved pages, coach isolation and restricted Sales and Accounts navigation.");
} finally {
  await browser.close();
}
