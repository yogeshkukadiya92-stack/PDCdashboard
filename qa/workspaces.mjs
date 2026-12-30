import assert from "node:assert/strict";

const defaults = { operations: "monitor", sales: "crm", finance: "payments" };

export async function expectHome(page, allowed = Object.keys(defaults)) {
  await page.locator("#dashboardHome").waitFor();
  await page.waitForURL("**/#home");
  const cards = page.locator("#dashboardHome [data-workspace]:visible");
  assert.deepEqual(
    await cards.evaluateAll((links) => links.map((link) => link.dataset.workspace)),
    allowed,
  );
  assert.equal(await page.locator(".sidebar:visible, .page-section:visible").count(), 0);
}

export async function goHome(page) {
  await page.locator('.sidebar a[href="#home"]').click();
  await page.locator("#dashboardHome").waitFor();
}

export async function openWorkspace(page, workspace, start = defaults[workspace]) {
  if (!(await page.locator("#dashboardHome").isVisible())) await goHome(page);
  await page.locator(`#dashboardHome [data-workspace="${workspace}"]`).click();
  await page.locator(`#view-${start}.active`).waitFor();
  await page.waitForURL(`**/#view-${start}`);
  assert.equal(await page.locator("#dashboardHome").isVisible(), false);
}

export async function expectViews(page, expected) {
  const visible = page.locator(".nav-links a[data-view]:visible");
  const views = await visible.evaluateAll((links) =>
    links.map((link) => link.dataset.view.replace(/^view-/, "")),
  );
  assert.deepEqual(views.sort(), [...expected].sort());
}
