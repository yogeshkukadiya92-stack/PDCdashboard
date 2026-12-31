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
const expectNoDemo = async () => {
  assert.equal(await source.count(), 0);
  assert.equal(await clearFilter.isVisible(), false);
  assert.equal(await demoDetails.count(), 0);
};
await expectMetrics({ pendingLeads: "0", newLeads: "0", totalCalls: "0" });
await expectStatuses(Array(8).fill(0));
await expectNoDemo();
assert.equal(await page.locator("#crmLeadRows [data-crm=detail]").count(), 0);
await page.getByRole("link", { name: "Services", exact: true }).click();
await page.setViewportSize({ width: 390, height: 844 });
const unusedService = page.locator("#view-services tr").filter({ hasText: "Therapy Session" });
await unusedService.getByRole("button", { name: "Delete", exact: true }).click();
const deleteDialog = page.locator("#crmDialog");
assert.match(await deleteDialog.innerText(), /Therapy Session/);
await deleteDialog.getByRole("button", { name: "Cancel", exact: true }).click();
await unusedService.waitFor();
await unusedService.getByRole("button", { name: "Delete", exact: true }).click();
await deleteDialog.getByRole("button", { name: "Delete service", exact: true }).click();
await unusedService.waitFor({ state: "detached" });
await page.setViewportSize({ width: 1440, height: 900 });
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
await page.locator("#crmDialog [name=followUpAt]").fill("2090-01-01T10:00");
await page.getByRole("button", { name: "Create lead", exact: true }).click();
await page.locator("#crmDialog").waitFor({ state: "hidden" });
await expectMetrics({ pendingLeads: "1", newLeads: "1" });
await expectNoDemo();
assert.deepEqual(await leadNames(), ["QA Buyer"]);
await expectStatuses([1, 0, 0, 0, 0, 0, 0, 0]);
for (const [selector, label] of [["#crmOwner", "Sales QA"], ["#crmService", "Workshop QA"], ["#crmStage", "New"], ["#crmFollow", "Upcoming"]]) {
  await page.locator(selector).selectOption({ label });
  assert.deepEqual(await leadNames(), ["QA Buyer"]);
}
for (const value of ["today", "due", "overdue"]) {
  await page.locator("#crmFollow").selectOption(value);
  assert.match(await leadRows.innerText(), /No matching leads/);
}
for (const selector of ["#crmOwner", "#crmService", "#crmStage", "#crmFollow"]) {
  await page.locator(selector).selectOption("");
}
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
