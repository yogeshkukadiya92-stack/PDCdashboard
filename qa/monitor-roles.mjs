import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import path from "node:path";
import { chromium } from "playwright";
import { expectHome, expectViews, openWorkspace } from "./workspaces.mjs";

const base = process.env.QA_BASE_URL;
if (!base || !/^http:\/\/127\.0\.0\.1:\d+$/.test(base) || new URL(base).port === "3000")
  throw new Error("Run through qa/run.mjs with its isolated test data directory.");

const browser = await chromium.launch({
  headless: true,
  channel: process.env.PDC_BROWSER_CHANNEL || undefined,
});
const password = "QaRoles12345";
const assigned = "qa-roles-assigned";
const other = "qa-roles-other";
const email = role => "qa-monitor-" + role + "@example.com";
const errors = [];

async function fixtures() {
  const admin = await browser.newContext();
  try {
    const post = async (route, data, method = "POST") => {
      const response = await admin.request.fetch(base + route, { method, data });
      const payload = await response.json();
      assert.ok(response.ok(), route + " " + (payload.error || response.status()));
      return payload;
    };
    await post("/api/auth/login", { email: "qa-admin@example.com", password: "QaTest12345" });
    const accounts = {};
    for (const role of ["manager", "coach", "finance"]) {
      accounts[role] = await post("/api/users", { name: "QA Monitor " + role, email: email(role), role, password });
    }
    const { today } = await post("/api/monitor", undefined, "GET");
    const shift = days => new Date(Date.parse(today) + days * 86400000).toISOString().slice(0,10);
    const yesterday = shift(-1);
    const clients = [assigned, other].map((id, i) => ({
      id, name: i ? "Roles QA Other" : "Roles QA Assigned", phone: "999000112" + (i + 3),
      lifecycle: "active", status: "Active", planMonths: i ? 3 : 2, startDate: i ? shift(-4) : yesterday,
      ...(i ? { endDate: shift(85) } : {}),
      nutritionist: "Dr Luv Patel", serviceAmount: 4000, receivedAmount: 500,
      paymentMode: "UPI", notes: "Private case history",
    }));
    await post("/api/clients", { clients, deleted: [] }, "PUT");
    // Seed the previous tracking date only on the harness's temporary database.
    // Saving the assignment will run the real overnight catch-up logic.
    const file = process.env.QA_TEST_DATABASE;
    if (file) {
      assert.match(path.basename(path.dirname(file)),/^pdc-browser-[A-Za-z0-9]{6}$/);
      const db = new DatabaseSync(file,{open:true});
      try {
        assert.equal(db.prepare("SELECT count(*) AS n FROM records WHERE kind='clients' AND id=?").get(assigned).n,1);
        db.prepare("INSERT OR REPLACE INTO monitor_tracking(client,last_date) VALUES(?,?)").run(assigned,yesterday);
      } finally { db.close(); }
    }
    return { coachId: accounts.coach.id, today };
  } finally {
    await admin.close();
  }
}

async function login(page, role) {
  await page.locator("#loginEmail").fill(email(role));
  await page.locator("#loginPassword").fill(password);
  await page.locator("#loginForm button[type=submit]").click();
  const workspace = role === "finance" ? "finance" : "operations";
  await expectHome(page, [workspace]);
  await openWorkspace(page, workspace);
  await expectViews(page, role === "finance"
    ? ["payments", "installments", "purchases", "commission"] : ["monitor"]);
  assert.equal(await page.locator("body").getAttribute("data-role"), role);
  assert.equal(await page.locator("#newClientButton:visible, #exportButton:visible, .file-button:visible").count(), 0);
}

async function logout(page, deniedView, allowedWorkspace) {
  await page.goto(base + "/#view-" + deniedView);
  await expectHome(page, [allowedWorkspace]);
  await page.locator("#homeLogout").click();
  await page.locator("#loginEmail").waitFor();
  assert.equal(await page.locator("#view-monitor").textContent(), "");
  assert.equal(await page.locator(".app-shell:visible, #dashboardHome:visible, dialog[open]").count(), 0);
}

try {
  const { coachId, today } = await fixtures();
  // Reuse the tab across logins so stale cards and client records are detectable.
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(10000);
  page.on("pageerror", error => errors.push(error.message));
  page.on("response", response => {
    const path = new URL(response.url()).pathname;
    if (path.startsWith("/api/") && response.status() >= 400 &&
        !(path === "/api/state" && response.status() === 401))
      errors.push(path + " " + response.status());
  });
  await page.goto(base);
  await login(page, "manager");
  const monitor = page.locator("#view-monitor.active");
  const rows = monitor.locator(".mon-matrix tbody tr");
  const row = rows.filter({ hasText: "Roles QA Assigned" });
  await monitor.locator("#monSearch").fill("Roles QA");
  await row.waitFor();
  assert.equal(await rows.count(), 2);
  await monitor.locator("[data-mon-tab=settings]").click();
  await monitor.locator("#monSettings [type=submit]").waitFor();
  await monitor.locator("[data-mon-tab=live]").click();
  await monitor.locator("#monSearch").fill("Roles QA");
  await row.locator("[data-mon-edit=profile]").click();
  await page.locator("#ciProfile [name=coachId]").selectOption(coachId);
  await page.locator("#ciProfile [name=goal]").fill("Roles QA private goal");
  await page.locator("#ciProfile [type=submit]").click();
  await page.getByText("Coaching profile saved.", { exact: true }).waitFor();
  await page.locator("[data-ci-action=close]").click();
  await monitor.locator("#monCoach option").filter({hasText:"QA Monitor coach"}).waitFor({state:"attached"});
  assert.doesNotMatch(await row.innerText(), /QA Monitor coach/);
  const planRow = rows.filter({hasText:"Roles QA Other"});
  const plan = planRow.locator(".mon-plan");
  assert.match(await plan.getAttribute("title"), /3 months · Day 5\/90 · 85 days left/);
  const changeService = async action => {
    await planRow.locator("[data-mon-edit=service]").click();
    const dialog = page.locator("#checkinDialog");
    page.once("dialog", d => d.accept());
    const response = page.waitForResponse(r => r.url().endsWith("/api/monitor/service"));
    await dialog.locator("[data-ci-action=" + action + "]").click();
    assert.equal((await response).status(), 200);
    await dialog.waitFor({state:"hidden"});
  };
  for (const action of ["pause", "stop"]) {
    await changeService(action);
    await planRow.getByText(action === "pause" ? "Service paused" : "Service stopped", {exact:true}).waitFor();
    assert.match(await planRow.getAttribute("class"), /mon-frozen/);
    assert.equal(await planRow.locator("[data-mon-edit]:not([data-mon-edit=service])").count(), 0);
    assert.equal(await plan.locator("b").textContent(), "Day 5/90");
  }
  await changeService("resume");
  await planRow.locator(".mon-current-weight").waitFor();
  assert.equal(await plan.locator("b").textContent(), "Day 5/90");
  await logout(page, "payments", "operations");

  await login(page, "coach");
  await row.waitFor();
  assert.equal(await row.locator("[data-mon-edit=service]").count(), 0);
  assert.equal(await rows.count(), 1);
  assert.equal(await monitor.locator("[data-mon-tab=settings]").count(), 0);
  assert.doesNotMatch(await monitor.innerText(), /Roles QA Other/);
  await row.locator("[data-mon-edit=profile]").click();
  const goal = page.locator("#ciProfile [name=goal]");
  assert.equal(await goal.inputValue(), "Roles QA private goal");
  assert.ok(await goal.isDisabled());
  assert.equal(await page.locator("#ciConsent, #ciProfile [type=submit], .ci-share").count(), 0);
  await page.locator("[data-ci-tab=feedback]").click();
  await page.locator("#ciFeedback [name=text]").fill("Roles QA reviewed");
  await page.locator("#ciFeedback [type=submit]").click();
  await page.getByText("Coach feedback saved.", { exact: true }).waitFor();
  await page.locator("[data-ci-action=close]").click();
  await monitor.locator("[data-mon-tab=feedback]").click();
  await monitor.locator(".mon-note").filter({ hasText: "Roles QA reviewed" }).waitFor();
  if(process.env.QA_TEST_DATABASE) {
    await monitor.locator("[data-mon-tab=pending]").click();
    const prior = monitor.locator("tr").filter({hasText:"Mark followed up"});
    await prior.locator("summary").click();
    await prior.locator(".mon-resolve [name=note]").fill("QA outreach complete");
    await prior.locator(".mon-resolve button").click();
    await monitor.getByText(/Follow-up notes/).click();
    await monitor.getByText("QA outreach complete",{exact:true}).waitFor();
    assert.equal(await prior.count(),0);
  }
  await logout(page, "crm", "operations");

  await login(page, "finance");
  const ledger = page.locator('#view-payments [data-action=installments][data-id="' + assigned + '"]');
  await ledger.click();
  await page.locator("#view-installments.active #paymentForm").waitFor();
  assert.equal(await page.locator("#detailClientSelect").inputValue(), assigned);
  assert.equal(await page.locator("#installmentTotal").innerText(), "₹500");
  assert.equal(await page.locator('#meetingHistory:visible, [data-action="payment-delete"]:visible').count(), 0);
  assert.doesNotMatch(await page.locator("body").innerText(),
    /Roles QA private goal|Roles QA reviewed|Private case history|Dr Luv Patel/);
  await page.locator("#paymentDate").fill(today);
  await page.locator("#paymentAmount").fill("750");
  await page.locator("#paymentEntryMode").selectOption("Cash");
  await page.locator("#paymentHolder").fill("QA Cashier");
  await page.locator("#paymentNote").fill("Roles QA receipt");
  const posted = page.waitForResponse(base + "/api/finance/installment");
  await page.locator("#addPaymentButton").click();
  const payment = await posted;
  assert.equal(payment.status(), 200);
  const updated = await payment.json();
  assert.equal(updated.id, assigned);
  assert.equal(updated.receivedAmount, 1250);
  await page.locator("#paymentHistory").getByText(/Roles QA receipt/).waitFor();
  assert.equal(await page.locator("#installmentTotal").innerText(), "₹1,250");
  await page.reload();
  await page.locator("#view-installments.active #detailClientSelect").selectOption(assigned);
  await page.locator("#paymentHistory").getByText(/Roles QA receipt/).waitFor();
  assert.equal(await page.locator("#installmentTotal").innerText(), "₹1,250");
  assert.equal(await page.locator('[data-action="payment-delete"]:visible').count(), 0);
  await page.locator('[data-view="view-payments"]').click();
  const receipt = page.locator(".collection-panel").filter({ hasText: "Cash payments" })
    .getByRole("row").filter({ hasText: "Roles QA receipt" });
  assert.match(await receipt.innerText(), /QA Cashier/);
  assert.match(await page.locator(".collection-panel").filter({ hasText: "Online payments" }).innerText(), /UPI/);
  await receipt.getByRole("button", { name: "Record deposit" }).click();
  const depositDialog = page.locator("#cashReceiptDialog");
  await depositDialog.getByLabel("Bank deposit reference").fill("QA-BANK-750");
  await depositDialog.getByRole("button", { name: "Save" }).click();
  await receipt.getByText("QA-BANK-750", { exact: false }).waitFor();
  await page.reload();
  await receipt.getByText("QA-BANK-750", { exact: false }).waitFor();
  for (const view of ["purchases", "commission"]) {
    await page.locator('[data-view="view-' + view + '"]').click();
    await page.locator("#view-" + view + ".active h3").waitFor();
  }
  await logout(page, "monitor", "finance");
  assert.deepEqual(errors, []);
  console.log("Manager assignments, scoped coach feedback and finance installments passed.");
} finally {
  await browser.close();
}
