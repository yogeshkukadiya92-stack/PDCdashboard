import { chromium } from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { expectHome, expectViews, goHome, openWorkspace } from "./workspaces.mjs";

const base = process.env.QA_BASE_URL;
if (!base) throw new Error("Run using the isolated browser runner.");
const browser = await chromium.launch({
  headless: true,
  channel: process.env.PDC_BROWSER_CHANNEL || "chrome",
});
const page = await browser.newPage();
const errors = [], ledger = [];
page.on("pageerror", (error) => errors.push(error.message));
const workspaces = {
  operations: ["monitor", "overview", "meetings", "clients", "history", "reminders", "operations", "team"],
  sales: ["crm", "sales-reports", "services"],
  finance: ["payments", "installments", "purchases", "commission"],
};
const outputPath = (file) => path.join(process.env.QA_OUTPUT_DIR, file);

async function auditLayout(view, screenshot) {
  const { width, height } = page.viewportSize();
  if (view === "Home") {
    await page.mouse.move(0, 0);
    assert.ok(await page.locator("#dashboardHome").evaluate((home) =>
      [...home.querySelectorAll("[data-workspace]")].every((card) => {
        const box = card.getBoundingClientRect();
        return box.top >= 0 && box.bottom <= innerHeight && card.scrollWidth <= card.clientWidth;
      }),
    ), `All dashboard choices should fit at ${width}×${height}`);
  }
  const state = await page.evaluate(() => {
    for (const animation of document.getAnimations()) {
      if (Number.isFinite(animation.effect?.getComputedTiming().endTime)) animation.finish();
    }
    const offenders = [...document.querySelectorAll("body *")]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width && r.right > innerWidth + 1 &&
          getComputedStyle(el).position !== "fixed" && !el.closest(".table-wrap,.crm-table-wrap");
      })
      .slice(0, 8)
      .map((el) => `${el.tagName}.${el.className}#${el.id}`);
    const controls = [...document.querySelectorAll("button, h1, h2, h3, label, summary, nav")]
      .filter(el => el.getClientRects().length)
      .map(el => el.innerText + " " + (el.getAttribute("aria-label") || ""))
      .join("\n");
    return { overflow: document.documentElement.scrollWidth - innerWidth, offenders,
      englishControls: !/\p{Script=Gujarati}|\p{Script=Devanagari}/u.test(controls) };
  });
  assert.ok(state.englishControls, `Expected English controls in ${view} at ${width}px`);
  ledger.push({ width, height, view, ...state });
  if (state.overflow > 1) console.log("OVERFLOW", width, view, state);
  if (screenshot) {
    await page.screenshot({
      path: outputPath(`audit-${width}-${screenshot}.png`),
      fullPage: true,
      animations: "disabled",
    });
  }
}

try {
  await page.goto(base);
  await page.locator("#loginEmail").fill("qa-admin@example.com");
  await page.locator("#loginPassword").fill("QaTest12345");
  await page.locator("#loginForm button[type=submit]").click();
  await page.locator("body.is-authenticated").waitFor();
  await expectHome(page);
  const captions = {
    operations: "Operations",
    sales: "Sales & CRM",
    finance: "Payment & Finance",
  };
  for (const [key, caption] of Object.entries(captions)) {
    const card = page.locator(`#dashboardHome [data-workspace="${key}"]`);
    assert.ok((await card.textContent()).replace(/\s+/g, " ").includes(caption), caption);
  }
  await page.setViewportSize({ width: 1536, height: 1024 });
  await auditLayout("Home", "home");
  for (const width of [1440, 1280, 1024, 845, 820, 768, 430, 390, 375, 320]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const capture = width === 390 || width === 1440;
    await expectHome(page);
    await auditLayout("Home", capture && "home");
    for (const [workspace, views] of Object.entries(workspaces)) {
      await openWorkspace(page, workspace);
      await expectViews(page, views);
      for (const view of views) {
        const link = page.locator(`.nav-links a[data-view="view-${view}"]`);
        await link.click();
        await page.locator(`#view-${view}.active`).waitFor();
        if (view === "meetings") await page.locator("#view-meetings .mt-grid").first().waitFor();
        await auditLayout((await link.textContent()).trim(), capture && view);
      }
      await goHome(page);
    }
  }
  await openWorkspace(page, "operations");
  await page.locator('.nav-links a[data-view="view-operations"]').click();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const tabs = await page.locator('#view-operations [data-ops="tab"]').evaluateAll(
      (els) => els.map((el) => ({ id: el.dataset.id, name: el.textContent.trim() })),
    );
    assert.ok(tabs.length > 0);
    assert.ok(!tabs.some((tab) => tab.id === "commission"));
    for (const tab of tabs) {
      const selector = `#view-operations [data-ops="tab"][data-id="${tab.id}"]`;
      await page.locator(selector).click();
      await page.locator(`${selector}[aria-pressed=true]`).waitFor();
      await auditLayout(`Operations / ${tab.name}`);
    }
  }
  await page.setViewportSize({ width: 1280, height: 600 });
  const team = page.getByRole("link", { name: "Team", exact: true });
  await team.click();
  await page.locator("#view-team.active").waitFor();
  assert.ok(await team.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight;
  }), "Sidebar items must be reachable on short laptop screens");
  await auditLayout("Short-screen sidebar / Team");
  await fs.writeFile(outputPath("audit-ledger.json"), JSON.stringify({ ledger, errors }, null, 2));
  assert.deepEqual(errors, []);
  assert.ok(ledger.every((row) => row.overflow <= 1), "All views must fit the viewport");
  console.log(`PASS: ${ledger.length} desktop/tablet/mobile route checks; no page errors or page overflow.`);
} finally {
  await browser.close();
}
