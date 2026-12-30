import { chromium } from "playwright";
import assert from "node:assert/strict";
import { lpReports } from "../cfl-lp.js";
import { openWorkspace,expectHome } from "./workspaces.mjs";
const base=process.env.QA_BASE_URL;
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/);
const browser=await chromium.launch({channel:process.env.PDC_BROWSER_CHANNEL||undefined});
try {
 const page=await browser.newPage();
 page.setDefaultTimeout(8000);
 const errors=[];
 page.on("pageerror",e=>errors.push(e.message));
 const createdAt="2026-12-01T01:00:00Z";
 const feed=lpReports({leads:[{id:"test",workshops:[{id:"one",name:"Workshop A"}],owner:"Rep",name:"Scoped lead",stage:"Contacted",createdAt}],
 calls:[{actor:"Rep",leadId:"test",connected:true,duration:73,startedAt:createdAt}]});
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
 assert.equal(await page.locator("#crmLeadRows [data-crm=call]").count(),0);
 await page.locator("#crmLeadRows [data-crm=detail]").click();
 assert.match(await page.locator("#crmDialog").innerText(),/1m 13s/);
 await page.locator("#crmDialog [data-crm=close]").click();
 await page.getByRole("link",{name:"Sales Reports"}).click();
 await page.locator("#reportTable").getByText("Rep").waitFor();
 await page.locator("#reportService").selectOption({label:"Workshop A"});
 await page.getByRole("button",{name:"Apply filters"}).click();
 await page.getByRole("button",{name:"Workshops",exact:true}).click();
 await page.locator("#reportTable").getByText("Workshop A").waitFor();
 assert.match(await page.locator("#view-sales-reports .crm-metrics").innerText(),/1m 13s/);
 await page.locator("#view-sales-reports [data-id=calls]").click();
 await page.locator("#reportTable").getByText("Scoped lead").waitFor();
 await page.locator("#view-sales-reports [data-crm=source-pdc]").click();
 await page.locator("#reportTable").waitFor();
 assert.doesNotMatch(await page.locator("#view-sales-reports").innerText(),/Scoped lead|Demo leads/);
 await page.locator("#view-sales-reports [data-crm=source-lp]").click();
 await page.locator("#reportTable").getByText("Rep").waitFor();
 await page.evaluate(()=>window.crmRefresh());
 assert.equal(reads,1);
 await page.locator("#view-sales-reports [data-crm=reload-lp]").click();
 await page.getByText(/Refresh failed/).filter({visible:true}).first().waitFor();
 assert.equal(reads,2);
 assert.match(await page.locator("#reportTable").innerText(),/Rep/);
 assert.deepEqual(errors,[]);
 console.log("PASS: LP default CRM, call history, reports and PDC isolation");
} finally { await browser.close(); }
