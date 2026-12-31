import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { istDay } from "../crm-domain.js";

const date = istDay(new Date());
const password = "Synthetic-PDC-role-test";
const sessions = {};
const users = {};
const privateClient = {
  id: "private-client",
  name: "Unassigned Client",
  phone: "9876543201",
  startDate: date,
  status: "Active",
  notes: "Private client notes",
  serviceAmount: 4000,
  receivedAmount: 0,
};
const ask = { date, question: "daily report" };
const report = { date, period: "daily", format: "xlsx" };
let server, dir, base, clientId;

// Give this suite its own database, loopback server and OS-assigned port.
async function start() {
  dir = mkdtempSync(path.join(tmpdir(), "pdc-monitor-roles-"));
  server = spawn(process.execPath, ["server.js"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: {
      HOST: "127.0.0.1",
      PORT: "0",
      DATA_DIR: dir,
      ADMIN_EMAIL: "admin@example.com",
      ADMIN_PASSWORD: password,
    },
  });
  let output = "", errors = "";
  server.stderr.on("data", chunk => { errors += chunk; });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.once("exit", code => reject(new Error("Server exited " + code + "\n" + errors)));
    server.stdout.on("data", chunk => {
      output += chunk;
      const match = output.match(/PDC server ready on port (\d+)\r?\n/);
      if (match) {
        base = "http://127.0.0.1:" + match[1];
        resolve();
      }
    });
  });
}

async function request(role, url, body, status = 200, method = body === undefined ? "GET" : "POST") {
  const res = await fetch(base + url, {
    method,
    signal: AbortSignal.timeout(15000),
    headers: { Cookie: sessions[role] || "", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = res.headers.get("content-type")?.includes("application/json");
  const data = json ? await res.json() : Buffer.from(await res.arrayBuffer());
  assert.equal(res.status, status, [role, method, url, res.status, data.error].join(" "));
  if (url === "/api/auth/login") {
    sessions[role] = res.headers.get("set-cookie")?.split(";")[0];
    assert.ok(sessions[role]);
  }
  return data;
}

before(async () => {
  await start();
  for (const role of ["admin", "salesperson", "finance", "manager", "coach", "teamleader"]) {
    const credentials = { email: role + "@example.com", password };
    if (role !== "admin") {
      const name = { coach: "કોચ પરીક્ષણ", teamleader: "टीम लीडर" }[role] || "Test " + role;
      await request("admin", "/api/users", { ...credentials, name, role }, 201);
    }
    users[role] = (await request(role, "/api/auth/login", credentials)).user;
    assert.equal(users[role].role, role);
  }
  const lead = await request("admin", "/api/leads", {
    name: "Assigned Client",
    phone: "9876543200",
    notes: "Private sales notes",
    assignedTo: users.salesperson.id,
  }, 201);
  const sale = await request("admin", "/api/leads/" + lead.id + "/sale", {
    confirmed: true, amount: 15000, received: 5000, months: 3, startDate: date,
    paymentMode: "UPI", nutritionist: "Dr Luv Patel", plan: "Private plan",
  }, 201);
  clientId = sale.clientId;
  assert.ok(clientId);
  await request("admin", "/api/clients", { clients: [privateClient], deleted: [] }, 200, "PUT");
  await request("manager", "/api/monitor/profile", {
    clientId, coachId: users.coach.id, leaderId: users.teamleader.id, goal: "Private coaching goal",
  });
  await request("manager", "/api/monitor/weekly", { clientId: privateClient.id, date, weight: 74.5 });
}, { timeout: 30000 });

after(async () => {
  if (server?.pid && server.exitCode == null && server.signalCode == null) {
    const closed = once(server, "close");
    server.kill();
    await closed;
  }
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test("coaching and finance sessions do not receive private records in general state", async () => {
  for (const role of ["manager", "coach", "teamleader", "salesperson", "finance"]) {
    const state = await request(role, "/api/state");
    assert.equal(state.user.role, role);
    assert.deepEqual(state.audit, []);
    assert.doesNotMatch(JSON.stringify(state), /Private coaching goal|Private client notes/);
    if (role !== "finance") assert.deepEqual(state.clients, []);
    if (["manager", "coach", "finance"].includes(role)) {
      for (const key of ["leads", "calls", "activities", "sales", "users"]) assert.deepEqual(state[key], []);
      assert.doesNotMatch(JSON.stringify(state), /Private sales notes|Private plan|98765432/);
      await request(role, "/api/backup", undefined, 403);
      await request(role, "/api/clients", { clients: [], deleted: [] }, 403, "PUT");
      await request(role, "/api/users", {}, 403);
    }
  }
});

test("manager assigns clients and manages reminders, coaches and leaders see only their assignment", async () => {
  const manager = await request("manager", "/api/monitor");
  assert.equal(manager.clients.length, 2);
  assert.equal(manager.clients.find(c => c.id === privateClient.id).weeks[0].weight, 74.5);
  await request("manager", "/api/monitor/settings", { leaderAfter: 3, adminAfter: 5 });
  for (const role of ["coach", "teamleader"]) {
    const view = await request(role, "/api/monitor");
    assert.equal(view.settings.leaderAfter, 3);
    assert.deepEqual(view.clients.map(c => c.id), [clientId]);
    assert.equal(view.clients[0].profile.goal, "Private coaching goal");
    assert.ok(view.reminderLog.every(entry => entry.clientId === clientId));
    assert.doesNotMatch(JSON.stringify(view), /Unassigned Client|Private sales notes|serviceAmount|receivedAmount|payments/);
    const feedback = { clientId, date, slot: "daily", text: "Review from " + role };
    await request(role, "/api/monitor/feedback", feedback);
    await request(role, "/api/monitor/feedback", { ...feedback, clientId: privateClient.id }, 403);
    await request(role, "/api/monitor/profile", { clientId, paused: true }, 403);
    await request(role, "/api/monitor/settings", { adminAfter: 7 }, 403);
    await request(role, "/api/monitor/issue-link", { clientId }, 403);
  }
  const view = await request("manager", "/api/monitor?date=" + date);
  assert.deepEqual(view.clients.find(c => c.id === clientId).days[0].feedback.map(f => f.by),
    [users.coach.name, users.teamleader.name]);
  assert.deepEqual(view.clients.find(c => c.id === privateClient.id).days, []);
});

test("finance, sales and signed-out users cannot read or update health data or export reports", async () => {
  for (const role of ["finance", "salesperson", "anonymous"]) {
    const status = role === "anonymous" ? 401 : 403;
    await request(role, "/api/monitor", undefined, status);
    await request(role, "/api/monitor/weekly", { clientId, date, weight: 68 }, status);
    await request(role, "/api/monitor/ask", ask, status);
    await request(role, "/api/monitor/export", report, status);
  }
});

test("answers, spreadsheets and PDF reports use the same staff scope as the monitor", async () => {
  for (const role of ["manager", "coach", "teamleader"]) {
    const result = await request(role, "/api/monitor/ask", ask);
    const count = role === "manager" ? 2 : 1;
    assert.equal(result.intent, "summary");
    assert.match(result.title, new RegExp("^" + count + " active client"));
    const missing = await request(role, "/api/monitor/ask", { date, question: "no food photos" });
    assert.equal(missing.items.length, count);
    assert.ok(missing.items.some(item => item.clientId === clientId));
    assert.equal(missing.items.some(item => item.clientId === privateClient.id), role === "manager");

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await request(role, "/api/monitor/export", report));
    const contents = workbook.worksheets.map(sheet => JSON.stringify(sheet.getSheetValues())).join("\n");
    assert.match(contents, /Assigned Client/);
    assert.equal(workbook.getWorksheet("Overview").getCell("A5").value, count);
    assert.equal(contents.includes(privateClient.name), role === "manager");
    assert.doesNotMatch(contents, /Private sales notes|Private client notes|Private plan/);
    if (role !== "manager") {
      await request(role, "/api/monitor/ask", { ...ask, clientId: privateClient.id }, 403);
      await request(role, "/api/monitor/export", { ...report, clientIds: [clientId, privateClient.id] }, 403);
    }
  }
  const pdf = await request("coach", "/api/monitor/export", {
    date, period: "weekly", format: "pdf", clientIds: [clientId],
  });
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
});

test("finance records installments once, preserves the opening balance and synchronizes the linked sale", async () => {
  const state = await request("finance", "/api/state");
  assert.equal(state.clients.length, 2);
  const client = state.clients.find(c => c.id === clientId);
  assert.equal(client.receivedAmount, 5000);
  assert.equal(state.purchases[0].received, 5000);
  assert.ok(Array.isArray(state.commissions));
  const payment = { clientId, revision: client.revision || 0, amount: 2000, date, mode: "Cash", note: "Receipt", holder: "Cashier A" };
  const route = "/api/finance/installment";
  for (const role of ["manager", "coach", "teamleader", "salesperson"]) {
    await request(role, route, payment, 403);
  }
  await request("anonymous", route, payment, 401);
  for (const amount of [-1, 0, 1.001, 10001]) {
    await request("finance", route, { ...payment, amount }, 400);
  }
  await request("finance", route, { ...payment, mode: "Unknown" }, 400);
  await request("finance", route, { ...payment, date: "invalid" }, 400);
  await request("finance", route, { ...payment, holder: "" }, 400);
  const paid = await request("finance", route, payment);
  assert.equal(paid.revision, payment.revision + 1);
  assert.deepEqual(paid.payments.map(p => p.amount), [5000, 2000]);
  assert.equal(paid.receivedAmount, 7000);
  assert.equal(paid.payments[1].note, "Receipt");
  assert.doesNotMatch(JSON.stringify(paid), /Private plan|98765432|nutritionist|crmLeadId/);
  await request("finance", route, payment, 409);
  const updated = await request("finance", "/api/state");
  assert.equal(updated.purchases[0].received, 7000);
  assert.deepEqual(updated.clients.find(c => c.id === clientId), paid);
  const admin = await request("admin", "/api/state");
  assert.equal(admin.sales.find(s => s.clientId === clientId).received, 7000);
  assert.equal(admin.audit.filter(a => a.action === "installment_recorded" && a.record_id === clientId).length, 1);

  const cashRoute = "/api/finance/cash-receipt";
  const receipt = { clientId, paymentId: paid.payments[1].id, revision: paid.revision };
  assert.equal(paid.payments[1].cash.holder, "Cashier A");
  const reassigned = await request("finance", cashRoute, { ...receipt, action: "holder", holder: "Cashier B" });
  const deposit = { ...receipt, revision: reassigned.revision, action: "deposit",
    holder: "Cashier B", date, reference: "BANK-123" };
  await request("coach", cashRoute, deposit, 403);
  await request("finance", cashRoute, { ...deposit, reference: "" }, 400);
  await request("finance", cashRoute, { ...deposit, date: "2000-01-01" }, 400);
  const deposited = await request("finance", cashRoute, deposit);
  assert.equal(deposited.receivedAmount, 7000);
  const cash = deposited.payments[1].cash;
  assert.equal(cash.history[0].holder, "Cashier A");
  assert.equal(cash.holder, "Cashier B");
  assert.equal(cash.deposit.reference, "BANK-123");
  assert.equal(cash.deposit.date, date);
  await request("finance", cashRoute, { ...deposit, revision: deposited.revision }, 409);

  const afterDeposit = await request("admin", "/api/state");
  const saved = afterDeposit.clients.find(c => c.id === clientId);
  assert.deepEqual(saved.payments[1].cash, cash);
  await request("admin", "/api/clients", {
    clients: [{ ...saved, receivedAmount: 5000, payments: saved.payments.slice(0, 1) }], deleted: [],
  }, 409, "PUT");

});

test("unassignment removes access immediately in the existing coach and team leader sessions", async () => {
  await request("manager", "/api/monitor/profile", { clientId, coachId: "", leaderId: "" });
  try {
    for (const role of ["coach", "teamleader"]) {
      const view = await request(role, "/api/monitor");
      assert.deepEqual(view.clients, []);
      assert.deepEqual(view.reminderLog, []);
      await request(role, "/api/monitor/weekly", { clientId, date, weight: 60 }, 403);
      await request(role, "/api/monitor/ask", { ...ask, clientId }, 403);
      await request(role, "/api/monitor/export", { ...report, clientIds: [clientId] }, 403);
    }
  } finally {
    await request("manager", "/api/monitor/profile", {
      clientId, coachId: users.coach.id, leaderId: users.teamleader.id,
    });
  }
});
