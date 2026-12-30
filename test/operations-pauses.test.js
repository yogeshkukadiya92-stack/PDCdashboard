import { test } from "node:test";
import assert from "node:assert/strict";
import { createGrowth } from "../growth.js";

test("held PDC services suppress renewals and freeze deliveries without losing payment or task history", async () => {
  const admin = { id: "admin", role: "admin" };
  const endDate = "2020-01-31";
  const data = {
    clients: [
      { id: "online", status: "Paused", endDate },
      { id: "direct", status: "Stopped", endDate },
      { id: "running", status: "Active", endDate },
    ],
    leads: [{ id: "lead", stage: "Purchased", assignedTo: "rep" }],
    sales: [{
      id: "sale", leadId: "lead", clientId: "online", salespersonId: "previous",
      confirmedAt: "2020-01-01", commissionRate: 10, received: 1000,
    }],
    deliveries: [{
      id: "sale", leadId: "lead", status: "In progress",
      tasks: [{ text: "Welcome", done: true }],
    }],
    renewals: [{ id: "sale", status: "Contacted" }],
  };
  const rows = kind => data[kind] || [];
  const record = (kind, id) => rows(kind).find(item => item.id === id);
  const growth = createGrowth({
    db: { prepare: () => ({ all: () => [admin] }) },
    rows, record,
    admin: () => {},
    leadAccess: (user, id) => record("leads", id),
    body: req => req.body,
    fail: (message, status) => { throw Object.assign(new Error(message), { status }); },
  });
  const original = structuredClone(data);
  const held = growth.dashboard(admin, "2020-01");
  assert.deepEqual(held.renewals.map(r => r.id), ["client:running"]);
  assert.equal(held.commissions[0].earned, 100);
  assert.equal(held.deliveries[0].serviceStatus, "Paused");
  const reassigned = growth.dashboard({ id: "rep", role: "salesperson" }, "2020-01");
  assert.equal(reassigned.deliveries[0].serviceStatus, "Paused");
  assert.deepEqual(reassigned.commissions, []);
  for (const [action, saleId] of [["delivery", "sale"], ["renewal", "sale"], ["renewal", "client:direct"]]) {
    await assert.rejects(
      growth.route({ method: "POST", body: { saleId } }, { pathname: "/api/operations/" + action }, admin),
      { status: 409, message: /Service (paused|stopped)/ },
    );
  }
  assert.deepEqual(data, original);
  data.clients[0].status = "Active";
  data.clients[1].status = "Active";
  const resumed = growth.dashboard(admin, "2020-01");
  assert.deepEqual(resumed.deliveries, original.deliveries);
  assert.equal(resumed.renewals.find(r => r.id === "sale").status, "Contacted");
  assert.ok(resumed.renewals.some(r => r.id === "client:direct"));
});
