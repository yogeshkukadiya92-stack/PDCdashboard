import assert from "node:assert/strict";
import path from "node:path";
import { chromium } from "playwright";
import { expectHome, openWorkspace } from "./workspaces.mjs";

const base = process.env.QA_BASE_URL;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base) || new URL(base).port === "3000")
  throw new Error("Run through qa/run.mjs with its isolated test server.");

const browser = await chromium.launch({
  headless: true,
  channel: process.env.PDC_BROWSER_CHANNEL || undefined,
});
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 890 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (["error","warning"].includes(msg.type()) && !/status of 401/.test(msg.text()))
      errors.push(new URL(msg.location().url || base,base).pathname+" "+msg.text());
  });
  page.on("response", (res) => {
    const url = new URL(res.url());
    if (url.pathname.startsWith("/api/meetings") && !res.ok())
      errors.push(url.pathname + " " + res.status());
  });
  const api = page.context().request;
  const get = async (resource) => {
    const result = await api.get(base + "/api/" + resource);
    assert.equal(result.status(), 200, resource);
    return result.json();
  };
  const capture = (name) => page.screenshot({
    path: path.join(process.env.QA_OUTPUT_DIR, "client-meetings-" + name + ".png"),
    fullPage: true, animations: "disabled",
  });
  await page.goto(base);
  await page.locator("body:not(.auth-pending) #loginEmail").fill("qa-admin@example.com");
  await page.locator("#loginPassword").fill("QaTest12345");
  await page.locator("#loginForm button[type=submit]").click();
  await expectHome(page);
  const { today } = await get("monitor");
  const clients = [3, 6].map((planMonths, i) => ({
    id: "qa-meetings-" + planMonths,
    name: ["Aditi Patel (Demo)", "Riya Shah (Demo)"][i],
    phone: "999000134" + i, planMonths, startDate: today, meetingDate: today,
    status: "Active", lifecycle: "active", serviceAmount: 12000, receivedAmount: 0,
  }));
  const saved = await api.put(base + "/api/clients", { data: { clients, deleted: [] } });
  assert.equal(saved.status(), 200);
  const clientId = clients[0].id;
  const readPlan = async () => {
    const { clients: roster } = await get("meetings");
    for (const client of clients) {
      const plan = roster.find((item) => item.id === client.id);
      assert.equal(plan?.meetings.length, client.planMonths, client.name);
      assert.equal(plan.meetings[0].date, today);
    }
    return roster.find((item) => item.id === clientId).meetings;
  };
  assert.ok((await readPlan()).every((meeting) => meeting.status === "Pending"));
  await openWorkspace(page, "operations");
  await page.locator('[data-view="view-meetings"]').click();
  const view = page.locator("#view-meetings.active");
  const grid = view.locator(".mt-grid").first();
  const filter = view.locator("#mtClient");
  const dialog = page.locator("#mtDialog");
  const field = (name) => dialog.locator(`[name="${name}"]`);
  const edit = view.locator(`[data-mt="edit"][data-client="${clientId}"][data-slot="0"]`).first();
  const submit = async () => {
    await dialog.locator("[type=submit]").click();
    await dialog.waitFor({ state: "hidden" });
  };
  const reload = async () => {
    await page.reload();
    await grid.waitFor();
    await filter.selectOption(clientId);
  };
  await grid.waitFor();
  assert.match(page.url(), /#view-meetings$/);
  assert.match(await page.title(), /PDC/i);
  assert.equal(await page.locator("vite-error-overlay, nextjs-portal").count(),0);
  assert.equal(await grid.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length), 7);
  await view.locator('[data-mt="google"]').click();
  await dialog.getByRole("heading",{name:"Google Calendar",exact:true}).waitFor();
  await dialog.locator('[data-mt=close]').first().click();
  await filter.selectOption(clientId);
  await view.locator('[data-mt="schedule"]').click();
  await dialog.waitFor();
  if (await field("clientId").inputValue() !== clientId)
    await field("clientId").selectOption(clientId);
  if (await field("slot").inputValue() !== "0") await field("slot").selectOption("0");
  await field("date").fill(today);
  await field("time").fill("10:30");
  const duration = field("duration");
  if (await duration.evaluate((el) => el.tagName === "SELECT")) await duration.selectOption("30");
  else await duration.fill("30");
  await capture("schedule");
  await submit();
  await reload();
  await edit.waitFor();
  const [scheduled] = await readPlan();
  assert.equal(scheduled.time, "10:30");
  assert.equal(Number(scheduled.duration), 30);
  assert.equal(scheduled.status, "Pending");
  await capture("desktop");
  await edit.click();
  assert.equal(await field("time").inputValue(), "10:30");
  const draft=new URL(await dialog.getByRole("link",{name:/Add to Google Calendar/}).getAttribute("href"));
  assert.equal(draft.hostname, "calendar.google.com");
  assert.equal(draft.searchParams.get("dates"),today.replaceAll("-","")+"T050000Z/"+today.replaceAll("-","")+"T053000Z");
  assert.doesNotMatch(decodeURIComponent(draft.href),/Aditi|999000/);
  const download=page.waitForEvent("download");
  await dialog.locator("[data-mt=ics]").click();
  const calendar = await (await download).createReadStream();
  let ics = "";
  for await (const data of calendar) ics += data.toString();
  assert.ok(ics.includes("BEGIN:VEVENT") && ics.includes("T050000Z") && ics.includes("T053000Z"));
  await field("status").selectOption("Done");
  await submit();
  await reload();
  assert.deepEqual((await readPlan()).map((m) => m.status), ["Done", "Pending", "Pending"]);
  const { meetingSummary } = (await get("monitor")).clients.find((c) => c.id === clientId);
  assert.equal(meetingSummary.done, 1);
  assert.equal(meetingSummary.total, 3);
  await page.setViewportSize({ width: 390, height: 844 });
  await capture("mobile");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.setViewportSize({ width:1171, height:830 });
  await page.locator('[data-view=view-monitor]').click();
  await page.locator("#monSearch").fill("Aditi Patel");
  const live = page.locator('[data-mon-meetings="'+clientId+'"]');
  await live.filter({hasText:"1/3 done"}).waitFor();
  await live.click();
  await grid.waitFor();
  assert.equal(await filter.inputValue(), clientId);
  await page.locator('[data-view=view-overview]').click();
  await page.locator('#overviewNutritionist').selectOption({label:"Dr Luv Patel"});
  const overview=page.locator('[data-overview-meetings="'+clientId+'"]');
  assert.match(await overview.innerText(),/1\/3 meetings done/);
  await overview.click();
  await grid.waitFor();
  assert.equal(await filter.inputValue(),clientId);
  await view.locator('[data-mt="today"]').click();
  await view.locator('[data-mt="next"]').click();
  const target=view.locator('.mt-day:not(.mt-out)').nth(2);
  const date=await target.getAttribute("data-date");
  await target.click();
  await view.locator('[data-mt="schedule"]').click();
  assert.equal(await field("date").inputValue(),date);
  assert.equal(await field("slot").inputValue(),"1");
  await submit();
  assert.equal((await readPlan())[1].date,date);
  assert.deepEqual(errors, []);
  console.log("PASS: Monthly client meeting counts, scheduling, reload, completed status, Live summary and mobile layout.");
} finally {
  await browser.close();
}
