import path from "node:path";
import { expectHome, openWorkspace } from "./workspaces.mjs";
const base = process.env.QA_BASE_URL;
if (!base)
  throw new Error(
    "Run npm run test:browser to create an isolated test database.",
  );
const output = process.env.QA_OUTPUT_DIR;
import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  headless: true,
  channel: process.env.PDC_BROWSER_CHANNEL || undefined,
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(base);
await page.locator("#loginEmail").fill("qa-admin@example.com");
await page.locator("#loginPassword").fill("QaTest12345");
await page.locator("#loginForm button[type=submit]").click();
await page.locator("body[data-role=admin]").waitFor();
await expectHome(page);
await openWorkspace(page, "sales");
const overview = page.locator("#salesOverview");
const source = page.locator("#salesSource");
const leadRows = page.locator("#crmLeadRows tr");
const clearFilter = page.locator("[data-sales-clear]");
const demoDetails = leadRows.locator("[data-demo-detail]");
const leadNames = () => leadRows.locator("td:first-child strong").allInnerTexts();
const metric = key => overview.locator(`[data-sales-key="${key}"]`);
const statuses = overview.locator("#salesStatuses button[data-sales-status]");
const statusButton = key => overview.locator(`#salesStatuses [data-sales-status="${key}"]`);
const expectStatuses = async counts => {
  const values = await statuses.locator("strong").allTextContents();
  assert.deepEqual(values.map(value => value.trim()), counts.map(String));
};
const expectReportRow = async (table, label, ...values) => {
  const row = overview.locator(`#${table} tr`).filter({ has: page.getByText(label, { exact: true }) });
  const cells = await row.locator("th, td").allTextContents();
  assert.deepEqual(cells.map(cell => cell.trim()), [label, ...values], `${table} / ${label}`);
};
const openReportCell = async (table, row, column, count) => {
  const report = overview.locator(`#${table}`);
  const index = (await report.locator("thead th").allTextContents()).indexOf(column);
  assert.ok(index > 0, `${table} / ${column}`);
  const record = report.locator("tr").filter({ has: page.getByText(row, { exact: true }) });
  const button = record.locator("td").nth(index - 1).locator("button[data-sales-drill]");
  const value = await button.innerText();
  await button.click();
  await clearFilter.waitFor();
  const summary = await page.locator("#salesSelection").innerText();
  const group = table === "salesPeople" ? column : row;
  if (group === "Total") assert.match(summary, /total|all products/i);
  else assert.ok(summary.includes(group), summary);
  assert.ok(summary.includes(value), summary);
  if (count) {
    assert.equal(await leadRows.count(), count, summary);
    assert.equal(new Set(await leadNames()).size, count, summary);
    assert.ok(summary.includes(`${count} lead`), summary);
  } else {
    assert.match(summary + " " + await page.locator("#crmLeadRows").innerText(), /0 leads|no .*leads/i);
    assert.equal(await leadRows.locator("[data-crm=detail], [data-demo-detail]").count(), 0);
  }
  return button;
};
const expectMetrics = async expected => {
  for (const [key, value] of Object.entries(expected)) {
    const amount = metric(key).locator("strong");
    await amount.filter({ hasText: value }).waitFor();
    assert.equal(await amount.innerText(), value, key);
  }
};
assert.equal(await source.inputValue(), "demo");
assert.equal(await page.locator("#salesPeriod").inputValue(), "all");
await expectMetrics({
  pendingLeads: "42", highlyInterested: "15",
  completedFollowups: "35", overdueFollowups: "12", convertedClients: "15",
  bookedRevenue: "₹1,50,000", amountReceived: "₹1,25,000", pendingPayment: "₹25,000",
});
const demoStatuses = {
  pending: 42, notConnected: 18, decision: 20, interested: 25,
  highlyInterested: 15, paymentPending: 7, fullyPaid: 8, notInterested: 12,
};
assert.deepEqual(await statuses.evaluateAll(buttons => buttons.map(button => button.dataset.salesStatus)), Object.keys(demoStatuses));
await expectStatuses(Object.values(demoStatuses));
for (const id of ["salespersonPerformance","productBusiness","leadSources","salesLeads","leadStatus"]) {
  await overview.locator("#salesJump").selectOption(id);
  const heading = page.locator(`#${id}Title`);
  assert.ok(await heading.evaluate(el => el === document.activeElement), id);
}
const demoGroups = [];
for (const [cells, count] of [
  ["#salesPeople thead th:not(:first-child)", 3],
  ["#salesProducts tbody th", 4],
  ["#salesSources tbody th", 5],
]) {
  const labels = await overview.locator(cells).allInnerTexts();
  assert.equal(labels.length, count, cells);
  assert.equal(new Set(labels.filter(label => label.trim())).size, count, cells);
  demoGroups.push(...labels);
}
await expectReportRow("salesProducts", "Total", "147", "15", "₹125K", "₹25K");
const allDemoNames = await leadNames();
assert.equal(allDemoNames.length, 147);
assert.equal(new Set(allDemoNames.filter(name => name.trim())).size, 147);
const groupedNames = [];
for (const [key, count] of Object.entries(demoStatuses)) {
  await statusButton(key).click();
  await clearFilter.waitFor();
  assert.equal(await leadRows.count(), count, key);
  assert.equal(await demoDetails.count(), count, key);
  const names = await leadNames();
  groupedNames.push(...names);
  if (key === "pending") {
    await demoDetails.first().click();
    const dialog = page.locator("#crmDialog");
    await dialog.waitFor();
    const details = await dialog.innerText();
    assert.ok(details.includes(names[0]));
    assert.match(details, /notes?/i);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
  }
  await clearFilter.click();
  assert.equal(await leadRows.count(), 147);
}
assert.deepEqual(groupedNames.sort(), allDemoNames.sort());
// A month contains leads created in that IST calendar month, regardless of current stage.
const period = page.locator("#salesPeriod");
const monthInput = page.locator("#salesMonth[type=month]");
const currentMonth = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7);
const [year, month] = currentMonth.split("-").map(Number);
const previousMonth = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
await period.selectOption("monthly");
assert.equal(await monthInput.inputValue(), currentMonth);
const monthlyNames = new Set();
const callsByMonth = {};
for (const selectedMonth of [currentMonth, previousMonth]) {
  if (selectedMonth !== currentMonth) await monthInput.fill(selectedMonth);
  assert.equal(await clearFilter.isVisible(), false);
  const total = Number(await metric("newLeads").locator("strong").innerText());
  callsByMonth[selectedMonth] = Number(await metric("totalCalls").locator("strong").innerText());
  assert.equal(await demoDetails.count(), total);
  const counts = (await statuses.locator("strong").allInnerTexts()).map(Number);
  assert.ok(total > 0 && total < 147, selectedMonth);
  assert.equal(counts.reduce((sum, count) => sum + count, 0), total, selectedMonth);
  const index = counts.findIndex(count => count > 0);
  await statuses.nth(index).click();
  await clearFilter.waitFor();
  assert.equal(await demoDetails.count(), counts[index]);
  const statusNames = await leadNames();
  await clearFilter.click();
  assert.equal(await demoDetails.count(), total);
  await openReportCell("salesProducts", "Total", "Leads", total);
  const names = await leadNames();
  assert.ok(statusNames.every(name => names.includes(name)), selectedMonth);
  for (const name of names) {
    assert.ok(!monthlyNames.has(name), `${name} appeared in both months`);
    monthlyNames.add(name);
  }
}
await monthInput.fill("2001-01");
assert.equal(await clearFilter.isVisible(), false);
await expectMetrics({ newLeads: "0" });
await expectStatuses(Array(8).fill(0));
assert.equal(await demoDetails.count(), 0);
// Both sales views share a month. The report date range, call log and export follow it.
await page.getByRole("link", {name:"Sales Reports",exact:true}).click();
const reportMonth = page.locator("#reportMonth");
await page.locator('#reportMonth[value="2001-01"]').waitFor();
assert.equal(await page.locator("#reportTo").inputValue(), "2001-01-31");
assert.match(await page.locator("#view-sales-reports .crm-page-heading p").innerText(), /0 new leads · 0 open leads without calls · 0 overdue/);
await reportMonth.fill(previousMonth);
assert.equal(await page.locator("#reportFrom").inputValue(), previousMonth + "-01");
assert.equal(await page.locator("#reportTo").inputValue(), new Date(Date.UTC(year,month-1,0)).toISOString().slice(0,10));
await page.locator('[data-crm="report-tab"][data-id="calls"]').click();
assert.equal(await page.locator("#reportTable [data-demo-detail]").count(),callsByMonth[previousMonth]);
const monthlyDownload = page.waitForEvent("download");
await page.locator("[data-crm=analytics-export]").click();
assert.equal((await monthlyDownload).suggestedFilename(), "pdc-demo-calls-" + previousMonth + ".csv");
await reportMonth.fill(currentMonth);
assert.equal(await page.locator("#reportTable [data-demo-detail]").count(),callsByMonth[currentMonth]);
await page.getByRole("link", {name:"CRM",exact:true}).click();
await monthInput.waitFor();
assert.equal(await monthInput.inputValue(),currentMonth);
await period.selectOption("all");
await expectStatuses(Object.values(demoStatuses));
assert.equal(await demoDetails.count(), 147);
// Six retries are included in Nisha's 40 calls. Each matching lead appears once.
const callsCell = await openReportCell("salesPeople", "Total Calls", "Nisha Shah", 34);
assert.match(await page.locator("#salesSelection").innerText(), /total calls/i);
assert.equal(await leadRows.filter({ hasText: "Nisha Shah" }).count(), 34);
await page.locator("#salesReturn").click();
assert.ok(await callsCell.evaluate(button => button === document.activeElement));
await clearFilter.click();
await openReportCell("salesProducts", "3-Month PDC", "Pending", 2);
assert.deepEqual(await leadNames(), ["Sneha Patel", "Shreya Vyas"]);
await demoDetails.first().click();
assert.match(await page.locator("#crmDialog").innerText(), /Sneha Patel/);
await page.keyboard.press("Escape");
await clearFilter.click();
await openReportCell("salesProducts", "Total", "Pending", 7);
await page.locator("#salesPeriod").selectOption("today");
assert.equal(await clearFilter.isVisible(), false);
await page.locator("#salesPeriod").selectOption("all");
assert.equal(await leadRows.count(), 147);
await openReportCell("salesSources", "Instagram Organic", "Leads", 45);
assert.equal(await leadRows.filter({ hasText: "Instagram Organic" }).count(), 45);
await clearFilter.click();
await statusButton("paymentPending").click();
await page.locator("#salesReturn").click();
await statusButton("paymentPending").click();
assert.equal(await leadRows.count(), 7);
await demoDetails.first().click();
const demoDialog = page.locator("#crmDialog");
assert.match(await demoDialog.innerText(), /Sneha Patel/);
assert.match(await demoDialog.innerText(), /₹3,500/);
assert.equal(await demoDialog.locator("a[href], [data-ops], form").count(), 0);
await page.keyboard.press("Escape");
await page.locator("#salesGroupStatus").selectOption("fullyPaid");
assert.equal(await leadRows.count(), 8);
await clearFilter.click();
await page.getByRole("link", {name:"Sales Reports",exact:true}).click();
await page.locator("#reportMode").waitFor();
assert.equal(await page.locator("#reportMode").inputValue(),"demo");
for (const [key, count] of Object.entries({salespeople:3, services:4, sources:5, effort:147, calls:110})) {
  await page.locator(`[data-crm="report-tab"][data-id="${key}"]`).click();
  assert.equal(await page.locator("#reportTable tbody tr").count(), count);
}
await page.locator("#reportOwner").selectOption({label:"Nisha Shah"});
await page.locator("[data-crm=report-refresh]").click();
assert.equal(await page.locator("#reportTable tbody tr").count(),40);
await page.locator("#reportMode").selectOption("pdc");
await page.locator("#reportMode").waitFor();
assert.equal(await page.locator("#reportTable [data-demo-detail]").count(),0);
await page.locator("#reportMode").selectOption("demo");
await page.locator("#reportMode").waitFor();
assert.equal(await page.locator("#reportTable tbody tr").count(),110);
await page.getByRole("link", {name:"CRM",exact:true}).click();
const expectNoDemo = async () => {
  assert.equal(await source.inputValue(), "pdc");
  assert.equal(await clearFilter.isVisible(), false);
  assert.equal(await demoDetails.count(), 0);
  const report = await overview.innerText();
  for (const label of demoGroups) assert.ok(!report.includes(label), label);
};
await openReportCell("salesProducts", "Total", "Converted", 15);
await source.selectOption("pdc");
await expectMetrics({ pendingLeads: "0", newLeads: "0", totalCalls: "0" });
await expectStatuses(Array(8).fill(0));
await expectNoDemo();
await source.selectOption("demo");
await expectMetrics({ pendingLeads: "42" });
assert.equal(await leadRows.count(), 147);
assert.equal(await page.locator("#crmLeadRows [data-crm=detail]").count(), 0);
await page.getByRole("link", { name: "Services", exact: true }).click();
await page.getByRole("button", { name: "+ Add service", exact: true }).click();
await page.locator("#crmDialog [name=name]").fill("Workshop QA");
await page.locator("#crmDialog [name=price]").fill("2500");
await page.locator("#crmDialog [name=deliveryOwner]").fill("Coach QA");
await page.getByRole("button", { name: "Save service", exact: true }).click();
await page.locator("#crmDialog").waitFor({ state: "hidden" });
await page.getByRole("link", { name: "CRM", exact: true }).click();
await page
  .getByRole("button", { name: "+ Add salesperson", exact: true })
  .click();
await page.locator("#crmDialog [name=name]").fill("Sales QA");
await page.locator("#crmDialog [name=email]").fill("sales-qa@example.com");
await page.locator("#crmDialog [name=password]").fill("QaSales12345");
await page.getByRole("button", { name: "Create account", exact: true }).click();
await page.locator("#crmDialog").waitFor({ state: "hidden" });
await page.getByRole("button", { name: "+ New Lead", exact: true }).click();
await page.locator("#crmDialog [name=name]").fill("QA Buyer");
await page.locator("#crmDialog [name=phone]").fill("9998887776");
await page
  .locator("#crmDialog [name=serviceId]")
  .selectOption({ label: "Workshop QA" });
await page
  .locator("#crmDialog [name=assignedTo]")
  .selectOption({ label: "Sales QA" });
await page.locator("#crmDialog [name=source]").fill("YouTube live");
await page.locator("#crmDialog [name=sourceDetails]").fill("October webinar");
await page.getByRole("button", { name: "Create lead", exact: true }).click();
await page.locator("#crmDialog").waitFor({ state: "hidden" });
await expectMetrics({ pendingLeads: "1", newLeads: "1" });
await expectNoDemo();
assert.deepEqual(await leadNames(), ["QA Buyer"]);
await expectStatuses([1, 0, 0, 0, 0, 0, 0, 0]);
await page
  .locator("#crmLeadRows")
  .getByRole("button", { name: "Log call", exact: true })
  .click();
await page.locator("#crmDialog [name=stage]").selectOption("Interested");
await page.locator("#crmDialog [name=durationSeconds]").fill("150");
await page
  .locator("#crmDialog [name=notes]")
  .fill("Asked about workshop timings; brochure shared.");
await page.getByRole("button", { name: "Save call", exact: true }).click();
await page.locator("#crmDialog").waitFor({ state: "hidden" });
await expectMetrics({ totalCalls: "1", connectedCalls: "1", pendingLeads: "0", highlyInterested: "0" });
await expectStatuses([0, 0, 0, 1, 0, 0, 0, 0]);
await page
  .locator("#crmLeadRows")
  .getByRole("button", { name: "Open", exact: true })
  .click();
await page
  .getByRole("button", { name: "Add activity note", exact: true })
  .click();
await page
  .locator("#crmDialog [name=text]")
  .fill("Follow-up message prepared.");
await page.getByRole("button", { name: "Save note", exact: true }).click();
await page.locator("#crmDialog").waitFor({ state: "hidden" });
await page
  .locator("#crmLeadRows")
  .getByRole("button", { name: "Open", exact: true })
  .click();
await page
  .getByRole("button", { name: "Record purchase", exact: true })
  .click();
assert.equal(
  await page.locator("#crmDialog [name=amount]").inputValue(),
  "2500",
);
assert.equal(await page.locator("#crmDialog [name=nutritionist]").count(), 0);
await page.locator("#crmDialog [name=received]").fill("500");
await page
  .getByRole("button", { name: "Record purchase", exact: true })
  .click();
await page.locator("#crmDialog").waitFor({ state: "hidden" });
await page
  .getByRole("button", { name: "Review purchase", exact: true })
  .click();
page.once("dialog", (d) => d.accept());
await page
  .getByRole("button", { name: "Confirm purchase", exact: true })
  .click();
await page.locator("#crmDialog").waitFor({ state: "hidden" });
await page
  .locator("#crmLeadRows")
  .getByRole("button", { name: "Open", exact: true })
  .click();
await page.getByRole("button", { name: "Record payment", exact: true }).click();
await page.locator("#crmDialog [name=amount]").fill("1000");
await page.locator("#crmDialog [name=note]").fill("QA balance payment");
await page.getByRole("button", { name: "Save payment", exact: true }).click();
await page.locator("#crmDialog").waitFor({ state: "hidden" });
await expectMetrics({
  amountReceived: "₹1,500", pendingPayment: "₹1,000", bookedRevenue: "₹2,500", convertedClients: "1",
});
await expectStatuses([0, 0, 0, 0, 0, 1, 0, 0]);
await overview.locator("#salesPeople").getByText("Sales QA", { exact: true }).waitFor();
await expectReportRow("salesProducts", "Workshop QA", "1", "1", "₹1,500", "₹1,000");
await expectReportRow("salesSources", "YouTube live", "1", "1", "₹1,500");
await page.getByRole("link", { name: "Sales Reports", exact: true }).click();
await page.getByRole("button", { name: "Services", exact: true }).click();
await page
  .locator("#reportTable")
  .getByText("Workshop QA", { exact: true })
  .waitFor();
assert.match(await page.locator("#reportTable").innerText(), /2m 30s/);
await page.screenshot({
  path: path.join(output, "pdc-reports-desktop.png"),
  fullPage: true,
});
for (const tab of ["Salespeople", "Lead sources", "Lead effort", "Call log"]) {
  await page.getByRole("button", { name: tab, exact: true }).click();
  await page.locator("#reportTable").waitFor();
}
const downloadEvent = page.waitForEvent("download");
await page.getByRole("button", { name: "Export current table" }).click();
const download = await downloadEvent;
await download.saveAs(path.join(output, "pdc-call-log.csv"));
for (const [workspace, names] of [
  ["operations", ["Overview", "Clients", "History", "Reminders", "Team"]],
  ["finance", ["Payments", "Installments", "Purchases", "Commission"]],
  ["sales", ["Services", "CRM"]],
]) {
  await openWorkspace(page, workspace);
  for (const name of names) {
    await page.getByRole("link", { name, exact: true }).click();
    await page.locator(`#view-${name.toLowerCase()}.active`).waitFor();
    if (name === "Purchases") {
      const row = page.locator("#view-purchases tr").filter({ hasText: "Workshop QA" });
      assert.match(await row.innerText(), /1,500/);
      await row.getByRole("button", { name: "Open", exact: true }).click();
      await page.getByRole("button", { name: "Record payment", exact: true }).waitFor();
      await page.getByRole("button", { name: "Close", exact: true }).click();
    }
    if (name === "Commission") {
      await page.locator("#view-commission table").waitFor();
      assert.match(await page.locator("#view-commission").innerText(), /Workshop QA/);
    }
  }
}
await page.getByRole("button", { name: "Import leads", exact: true }).click();
await page
  .locator("#crmDialog [name=serviceId]")
  .selectOption({ label: "Workshop QA" });
await page
  .locator("#leadCSV")
  .setInputFiles({
    name: "leads.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      'name,phone,source,notes\n"QA Import, Lead",9998887775,Referral,"Asked for details"\n',
    ),
  });
await page.getByText("1 rows found. First 5 shown:").waitFor();
await page
  .locator("#crmDialog")
  .getByRole("button", { name: "Import leads", exact: true })
  .click();
await page.locator("#crmDialog").waitFor({ state: "hidden" });
await leadRows.filter({ hasText: "QA Import" }).waitFor();
for (const [table, row, column] of [
  ["salesProducts", "Workshop QA", "Pending"],
  ["salesSources", "YouTube live", "Revenue Received"],
]) {
  await openReportCell(table, row, column, 1);
  assert.deepEqual(await leadNames(), ["QA Buyer"]);
  await clearFilter.click();
  assert.equal(await leadRows.count(), 2);
}
await openReportCell("salesSources", "Referral", "Converted", 0);
await clearFilter.click();
assert.equal(await leadRows.count(), 2);
for (const filter of [metric("connectedCalls"), statusButton("paymentPending")]) {
  await filter.click();
  await clearFilter.waitFor();
  assert.equal(await leadRows.count(), 1);
  assert.match(await leadRows.innerText(), /QA Buyer/);
  await clearFilter.click();
  assert.equal(await leadRows.count(), 2);
}
await page.locator("#crmSearch").fill("QA Import");
assert.equal(await page.locator("#crmLeadRows tr").count(), 1);
await page.reload();
await page.locator("body[data-role=admin]").waitFor();
await page.locator("#view-crm.active").waitFor();
await page.setViewportSize({ width: 390, height: 844 });
await page.getByRole("link", { name: "Services", exact: true }).click();
await page.getByRole("button", { name: "+ Add service", exact: true }).click();
await page.screenshot({
  path: path.join(output, "pdc-mobile-form.png"),
  fullPage: true,
});
await page.getByRole("button", { name: "Cancel", exact: true }).click();
await page.getByRole("link", { name: "Sales Reports", exact: true }).click();
await page.getByRole("button", { name: "Lead effort", exact: true }).click();
await page.screenshot({
  path: path.join(output, "pdc-reports-mobile.png"),
  fullPage: true,
});
assert.ok(
  await page.evaluate(
    () => document.documentElement.scrollWidth <= innerWidth + 1,
  ),
  "mobile page overflow",
);
assert.deepEqual(errors, []);
console.log(
  "PASS: admin services, salesperson, lead, call, note, purchase, approval, payment, all report tables, export, import, navigation, reload, mobile; no page errors.",
);
await browser.close();
