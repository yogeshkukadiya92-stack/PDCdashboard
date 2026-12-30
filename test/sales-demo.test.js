import test from "node:test";
import assert from "node:assert/strict";
import { createSalesDemo } from "../sales-demo.js";
import { salesSummary } from "../sales-summary.js";
import { analyticsReport, istDay } from "../crm-domain.js";

const now = new Date("2026-12-30T10:00:00+05:30");

test("demo records are repeatable, isolated and contain only masked phones", () => {
  const demo = createSalesDemo(now);
  const copy = createSalesDemo(now);
  assert.deepEqual(demo,copy);
  assert.equal(demo.isDemo,true);
  assert.deepEqual(demo.user,{role:"admin",id:"sales-demo-admin",name:"Demo Admin"});
  assert.equal(demo.leads.length,147);
  for (const key of ["name","id","phone"]) {
    assert.equal(new Set(demo.leads.map(l => l[key])).size,147);
  }
  for (const lead of demo.leads) {
    assert.match(lead.phone,/^•••••• \d{4}$/);
    assert.ok(lead.city && lead.notes && lead.sourceDetails);
    assert.ok(demo.users.some(u => u.id === lead.assignedTo && u.role === "salesperson"));
    assert.ok(demo.services.some(s => s.id === lead.serviceId && s.name === lead.service));
  }
  copy.leads[0].notes = "";
  copy.services[0].name = "";
  assert.ok(demo.leads[0].notes && demo.services[0].name);
});

test("every status and overview drilldown resolves to the corresponding demo leads", () => {
  const demo = createSalesDemo(now);
  const {groups,breakdown,...totals} = salesSummary(demo,{now});
  assert.deepEqual(totals,{
    pendingLeads:42, newLeads:147, contactedLeads:87, highlyInterested:15,
    totalCalls:110, connectedCalls:75, talkSeconds:24300, connectionRate:68.2,
    completedFollowups:35, overdueFollowups:12, convertedClients:15,
    bookedRevenue:150000, amountReceived:125000, pendingPayment:25000,
  });
  assert.deepEqual(breakdown.status.map(r => [r.key,r.ids.length]),[
    ["pending",42], ["notConnected",18], ["decision",20], ["interested",25],
    ["highlyInterested",15], ["paymentPending",7], ["fullyPaid",8], ["notInterested",12],
  ]);
  const ids = new Set(demo.leads.map(l => l.id));
  assert.deepEqual(new Set(breakdown.status.flatMap(s => s.ids)),ids);
  for (const group of Object.values(groups)) {
    assert.ok(group.length && group.every(id => ids.has(id)));
  }
  assert.equal(groups.totalCalls.length,93);
  assert.equal(groups.completedFollowups.length,35);
  assert.deepEqual(groups.pendingPayment,breakdown.status[5].ids);
  assert.deepEqual(breakdown.people.map(p => [p.totalCalls,p.completedFollowups,p.overdueFollowups]),[
    [40,15,2],[35,12,4],[35,8,6],
  ]);
  assert.equal(breakdown.products.length,4);
  assert.equal(breakdown.sources.length,5);
  for (const rows of [breakdown.people,breakdown.products,breakdown.sources]) {
    for (const key of ["convertedClients","amountReceived","pendingPayment"]) {
      assert.equal(rows.reduce((sum,r) => sum + r[key],0),totals[key]);
    }
  }
});

test("histories stay in sequence and date filters work across the IST year boundary", () => {
  const clock = new Date("2027-01-01T00:00:00+05:30");
  const demo = createSalesDemo(clock);
  const leads = new Map(demo.leads.map(l => [l.id,l]));
  const history = [...demo.activities,...demo.calls,...demo.completedFollowups,...demo.sales];
  assert.equal(new Set(history.map(e => e.id)).size,history.length);
  for (const event of history) {
    const lead = leads.get(event.leadId);
    assert.equal(event.actorId || event.salespersonId,lead.assignedTo);
    assert.ok(lead.createdAt <= event.createdAt && event.createdAt <= lead.updatedAt);
    assert.ok(lead.updatedAt <= clock.toISOString());
    if (event.confirmedAt) assert.ok(event.createdAt <= event.confirmedAt && event.confirmedAt <= lead.updatedAt);
  }
  assert.ok(demo.calls.every(c => c.notes && (c.durationSeconds > 0) === (c.outcome === "Connected")));
  const day = istDay(clock);
  const today = salesSummary(demo,{from:day,to:day,now:clock});
  assert.ok(today.newLeads > 0 && today.newLeads < demo.leads.length);
  assert.equal(today.pendingLeads,42);
  assert.equal(today.overdueFollowups,12);
  assert.equal(today.totalCalls,0);
  assert.equal(today.completedFollowups,0);
  assert.equal(today.convertedClients,0);
});

test("the CRM analytics report agrees with the overview and has all 147 lead histories", () => {
  const {users,leads,calls,sales,services,activities} = createSalesDemo();
  const {totals,effort} = analyticsReport(users,leads,calls,sales,services,{},activities);
  assert.deepEqual(totals,{
    leads:147,attempts:110,connected:75,workedLeads:93,confirmed:15,people:15,
    revenue:150000,received:125000,pending:25000,talkTimeSeconds:24300,
    awaitingApproval:0,unworked:42,overdue:12,
  });
  assert.equal(effort.length,147);
  assert.ok(effort.every(row => row.activities > 0 && row.lastNote));
});
