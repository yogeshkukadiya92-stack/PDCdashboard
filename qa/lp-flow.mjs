import { chromium } from "playwright";
import path from "node:path";
import assert from "node:assert/strict";
import { lpReports } from "../cfl-lp.js";
import { openWorkspace,expectHome } from "./workspaces.mjs";
const base=process.env.QA_BASE_URL;
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/);
const browser=await chromium.launch({channel:process.env.PDC_BROWSER_CHANNEL||undefined});
try {
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 page.setDefaultTimeout(8000);
 const errors=[];
 page.on("pageerror",e=>errors.push(e.message));
 const createdAt="2026-12-01T01:00:00Z";
 const feed=lpReports({leads:[{id:"test",workshops:[{id:"one",name:"Workshop A"}],owner:"Rep",name:"Scoped lead",stage:"Contacted",createdAt},
   ...Array.from({length:51},(_,i)=>({id:"extra-"+i,workshops:[{id:"two",name:"Workshop B"}],owner:"Second rep",name:"Extra lead "+i,stage:"Not Contacted but Msg Sent",createdAt:"2026-01-01T01:00:00Z"}))],
 calls:[{actor:"Rep",leadId:"test",connected:true,duration:73,startedAt:createdAt},
     {actor:"Rep",leadId:"test",connected:false,duration:30,startedAt:createdAt}]});
 await page.route("**/api/state",async route=>{
   const response=await route.fetch();
   await route.fulfill({response,json:{...await response.json(),lpEnabled:true}});
 });
 let reads=0;
 await page.route("**/api/cfl-lp*",route=>{
   reads++;
   if (route.request().url().endsWith("?refresh=1")) return route.abort();
   return route.fulfill({json:feed});
 });
 await page.goto(base);
 await page.locator("#loginEmail").fill("qa-admin@example.com");
 await page.locator("#loginPassword").fill("QaTest12345");
 await page.locator("#loginForm button[type=submit]").click();
 await expectHome(page);
 await openWorkspace(page,"sales");
 await page.locator("#crmLeadRows").getByText("Scoped lead",{exact:true}).waitFor();
 const list=page.locator("#crmLeadRows");
 assert.equal(await list.locator("[data-crm=call]").count(),0);
 assert.match(await page.locator("#crmPageCount").innerText(),/1–50 of 52/);
 await page.locator("#crmNextPage").click();
 assert.match(await page.locator("#crmPageCount").innerText(),/51–52 of 52/);
 await page.locator("#crmStage").selectOption({label:"Not Contacted but Msg Sent"});
 assert.match(await page.locator("#crmPageCount").innerText(),/1–50 of 51/);
 await page.locator("#crmOwner").selectOption({label:"Rep"});
 assert.match(await list.innerText(),/No matching leads/);
 await page.locator("#crmStage").selectOption({label:"Connected"});
 await page.locator("#crmService").selectOption({label:"Workshop A"});
 await page.locator("#crmSearch").fill(" Scoped lead ");
 assert.match(await list.innerText(),/Scoped lead/);
 for (const width of [320,390,430]) {
   await page.setViewportSize({width,height:844});
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`CRM overflow at ${width}`);
 }
 await page.setViewportSize({width:390,height:844});
 await page.locator("#salesLeadList").scrollIntoViewIfNeeded();
 await page.screenshot({path:path.join(process.env.QA_OUTPUT_DIR,"pdc-lp-mobile.png")});
 await page.locator("#crmLeadRows [data-crm=detail]").click();
 assert.match(await page.locator("#crmDialog").innerText(),/1m 13s/);
 await page.locator("#crmDialog [data-crm=close]").click();
 for (const period of ["today","week","month","last30","monthly","all"]) {
   await page.locator("#salesPeriod").selectOption(period);
   assert.equal(await page.locator("#salesPeriod").inputValue(),period);
   if (period==="monthly") {
     await page.locator("#salesMonth").fill("2026-01");
     assert.match(await page.locator("#salesLeadsTitle").innerText(),/Jan 2026/);
     await page.locator("#crmOwner").selectOption("");
     await page.locator("#crmStage").selectOption("");
     await page.locator("#crmService").selectOption("");
     await page.locator("#crmSearch").fill("");
     assert.match(await page.locator("#crmPageCount").innerText(),/1–50 of 51/);
   }
 }
 const overviewOwner = page.getByRole("combobox",{name:"Overview salesperson"});
 const totalCalls = page.locator('#salesOverview [data-sales-key="totalCalls"] strong');
 await overviewOwner.selectOption({label:"Rep"});
 assert.equal(await totalCalls.innerText(),"2");
 assert.doesNotMatch(await page.locator("#salesPeople thead").innerText(),/Second rep/);
 assert.match(await list.innerText(),/Scoped lead/);
 assert.doesNotMatch(await list.innerText(),/Extra lead/);
 await page.locator('#salesOverview button[data-sales-key="totalCalls"]').click();
 assert.match(await page.locator("#salesResultCount").innerText(),/^1 lead$/);
 await overviewOwner.selectOption({label:"Second rep"});
 assert.equal(await totalCalls.innerText(),"0");
 assert.match(await page.locator("#crmPageCount").innerText(),/1–50 of 51/);
 assert.doesNotMatch(await list.innerText(),/Scoped lead/);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await overviewOwner.selectOption("");
 assert.match(await page.locator("#crmPageCount").innerText(),/1–50 of 52/);
 await page.locator("#salesJump").selectOption("salesLeads");
 assert.equal(await page.evaluate(()=>document.activeElement.id),"salesLeadsTitle");
 await page.getByRole("link",{name:"Sales Reports"}).click();
 await page.locator("#reportTable").getByText("Rep",{exact:true}).waitFor();
 await page.locator("#reportOwner").selectOption({label:"Rep"});
 await page.locator("#reportSource").selectOption({label:"CFL"});
 await page.locator("#reportFrom").fill("2026-12-01");
 await page.locator("#reportTo").fill("2026-12-01");
 await page.locator("#reportService").selectOption({label:"Workshop A"});
 await page.getByRole("button",{name:"Apply filters"}).click();
 await page.getByRole("button",{name:"Workshops",exact:true}).click();
 await page.locator("#reportTable").getByText("Workshop A").waitFor();
 assert.match(await page.locator("#view-sales-reports .crm-metrics").innerText(),/1m 13s/);
 assert.doesNotMatch(await page.locator("#reportTable").innerText(),/Workshop B/);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await page.locator("#view-sales-reports [data-id=calls]").click();
 const callRows=page.locator("#reportTable").getByText("Scoped lead",{exact:true});
 await callRows.first().waitFor();
 assert.equal(await callRows.count(),2);
 await page.locator("#view-sales-reports [data-crm=source-pdc]").click();
 await page.locator("#reportTable").waitFor();
 assert.doesNotMatch(await page.locator("#view-sales-reports").innerText(),/Scoped lead|Demo leads/);
 await page.locator("#view-sales-reports [data-crm=source-lp]").click();
 await page.locator("#reportTable").getByText("Rep",{exact:true}).waitFor();
 await page.evaluate(()=>window.crmRefresh());
 assert.equal(reads,1);
 await page.locator("#view-sales-reports [data-crm=reload-lp]").click();
 await page.getByText(/Refresh failed/).filter({visible:true}).first().waitFor();
 assert.equal(reads,2);
 assert.match(await page.locator("#reportTable").innerText(),/Rep/);
 assert.deepEqual(errors,[]);
 console.log("PASS: LP default CRM, call history, reports and PDC isolation");
} finally { await browser.close(); }
