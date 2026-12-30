import assert from "node:assert/strict";
import { test } from "node:test";
import { istDay } from "../crm-domain.js";
import { createMeetings } from "../meeting-api.js";
import { monthlyMeetings, meetingSummary } from "../meeting-plan.js";

const admin = { id: "operator", role: "admin" };
const today = istDay(Date.now());
const tomorrow = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);
const booking = {
  clientId: "first", revision: 0, slot: 0, date: today,
  time: "10:30", duration: 30, status: "Pending",
};
const privateData = /confidential|9990001456|serviceAmount|bookedBy|weight|notes|goal|payments|secret/i;

// Match the server's detached JSON records. No database, credentials or external requests.
function fixture() {
  const store = { clients: new Map(), clientCalendar: new Map(), calendarConnections: new Map() };
  const put = (kind, row) => store[kind].set(row.id, structuredClone(row));
  const rows = (kind) => structuredClone([...store[kind].values()]);
  const record = (kind, id) => structuredClone(store[kind].get(id));
  const outbound = [];
  const calendar = {
    failNext: false,
    async syncClientMeeting(user, event) {
      outbound.push(structuredClone(event));
      if (this.failNext) {
        this.failNext = false;
        throw new Error("confidential upstream diagnostic");
      }
      return { googleUrl: "https://calendar.google.com/example" };
    },
  };
  const monitor = {
    canSeeClient: (u, c) => u.role === "admin" || (u.role === "coach" && c.coachId === u.id),
  };
  const { route, protectBookings } = createMeetings({
    rows, record, put, calendar, monitoring: monitor, transaction: (fn) => fn(),
    body: async (req) => req.input, audit() {},
    fail(message, status = 400) { throw Object.assign(new Error(message), { status }); },
  });
  const request = async (action = "", input, user = admin) => {
    let result;
    const req = { method: action ? "POST" : "GET", input };
    const pathname = "/api/meetings" + (action ? "/" + action : "");
    await route(req, { pathname }, user, (response) => { result = response; });
    return result;
  };
  for (const [id, planMonths, coachId] of [["first", 3, "coach-a"], ["second", 6, "coach-b"]]) {
    put("clients", {
      id, planMonths, coachId, name: "Demo " + id, phone: "9990001456", status: "Active",
      startDate: today, meetingDate: today, serviceAmount: 9000, notes: "confidential profile",
      meetings: [{ id: "original", date: today, status: "Pending", weight: "76", goal: "confidential goal", notes: "confidential notes" }],
    });
  }
  put("calendarConnections", { id: "mine", ownerId: admin.id, calendarId: "writable", secret: "confidential key" });
  return { request, record, put, calendar, outbound, protectBookings };
}

test("PDC generates one slot per month without drifting after February or a short month", () => {
  for (const [year, feb] of [[2027, 28], [2028, 29]]) {
    const client = { startDate: year + "-01-31", planMonths: 6 };
    assert.deepEqual(monthlyMeetings(client).map(m => m.date),
      ["01-31", "02-" + feb, "03-31", "04-30", "05-31", "06-30"].map(date => year + "-" + date));
  }
  const short = { startDate: "2026-12-15", planMonths: 3, meetingDate: "2026-12-21" };
  assert.deepEqual(monthlyMeetings(short).map(m => m.date), ["2026-12-21", "2027-01-21", "2027-02-21"]);
});

test("moving the first slot preserves later dates, identifiers, notes and status totals", async () => {
  const { request, record } = fixture();
  const initial = (await request()).clients;
  assert.deepEqual(initial.map(c => c.meetings.length), [3, 6]);
  const original = monthlyMeetings(record("clients", "first"));
  await request("save", { ...booking, date: tomorrow });
  const moved = record("clients", "first");
  assert.equal(moved.meetings[0].date, tomorrow);
  assert.equal(moved.meetings[0].id, "original");
  assert.equal(moved.meetings[0].notes, "confidential notes");
  assert.deepEqual(moved.meetings.slice(1), original.slice(1));
  assert.deepEqual(meetingSummary(moved, today), {
    total: 3, done: 0, missed: 0, scheduled: 1, nextDate: tomorrow, nextTime: "10:30",
  });
  await request("save", { ...booking, revision: 1, status: "Done" });
  await request("save", { ...booking, revision: 2, slot: 1, status: "Missed", time: "12:00" });
  assert.deepEqual(meetingSummary(record("clients", "first"), today), {
    total: 3, done: 1, missed: 1, scheduled: 0, nextDate: original[2].date, nextTime: "",
  });
});

test("Meetings requires a page grant and current client assignment for both reads and writes", async () => {
  const { request, put, record } = fixture();
  const coach = { id: "coach-a", role: "coach" };
  for (const u of [coach, { id: "sales", role: "salesperson", pages: ["meetings"] },
    { id: "finance", role: "finance", pages: ["meetings"] }]) {
    await assert.rejects(request("", null, u), { status: 403 });
    await assert.rejects(request("save", booking, u), { status: 403 });
  }
  coach.pages = ["monitor", "meetings"];
  const visible = await request("", null, coach);
  assert.deepEqual(visible.clients.map(c => c.id), ["first"]);
  assert.doesNotMatch(JSON.stringify(visible), privateData);
  await assert.rejects(request("save", { ...booking, clientId: "second" }, coach), { status: 404 });
  await assert.rejects(request("save", { ...booking, connectionId: "mine" }, coach), { status: 403 });
  await request("save", booking, coach);
  coach.pages = ["monitor"];
  await assert.rejects(request("clear", { ...booking, revision: 1 }, coach), { status: 403 });
  put("clients", { ...record("clients", "first"), coachId: "coach-b" });
  coach.pages.push("meetings");
  assert.deepEqual((await request("", null, coach)).clients, []);
  await assert.rejects(request("clear", { ...booking, revision: 1 }, coach), { status: 404 });
});

test("paused, stopped and expired clients stay on file without permitting bookings", async () => {
  const { request, put, record, outbound } = fixture();
  const client = record("clients", "first");
  for (const change of [{ status: "Paused" }, { status: "Stopped" },
    { startDate: "2020-01-01", endDate: "2020-03-31" }]) {
    put("clients", { ...client, ...change });
    assert.equal((await request()).clients.find(c => c.id === "first").editable, false);
    await assert.rejects(request("save", { ...booking, connectionId: "mine" }), { status: 409 });
    assert.deepEqual(record("clients", "first"), { ...client, ...change });
  }
  assert.equal(outbound.length, 0);
});

test("invalid slots, out-of-plan dates and premature completion cannot change the plan", async () => {
  const { request, record } = fixture();
  const before = record("clients", "first");
  for (const change of [{ slot: 3 }, { date: "2020-01-01" }, { time: "24:00" },
    { duration: 0 }, { status: "Done", date: tomorrow }, { status: "Missed", date: tomorrow }])
    await assert.rejects(request("save", { ...booking, ...change }), { status: 400 });
  assert.deepEqual(record("clients", "first"), before);
});

test("stale edits and time conflicts are rejected but back-to-back appointments are allowed", async () => {
  const { request, record, protectBookings } = fixture();
  await request("save", booking);
  const booked = record("clients", "first");
  await assert.rejects(request("save", { ...booking, time: "13:00" }), { status: 409 });
  await assert.rejects(request("save", { ...booking, revision: 1, slot: 1 }), { status: 409 });
  for (const time of ["10:15", "10:30", "10:59"])
    await assert.rejects(request("save", { ...booking, clientId: "second", time }), { status: 409 });
  assert.deepEqual(record("clients", "first"), booked);
  assert.throws(() => protectBookings(booked, { ...booked, meetings: [] }), { status: 409 });
  assert.doesNotThrow(() => protectBookings(booked, null));
  const unbooked = record("clients", "second");
  assert.throws(() => protectBookings(unbooked, { ...unbooked, meetings: booked.meetings }), { status: 409 });
  await request("save", { ...booking, clientId: "second", time: "11:00" });
  assert.equal(record("clients", "second").meetings[0].time, "11:00");
});

test("Google failures preserve local bookings, retries and removal use one event ID and omit private details", async () => {
  const { request, calendar, record, outbound, protectBookings } = fixture();
  calendar.failNext = true;
  const result = await request("save", { ...booking, connectionId: "mine" });
  assert.equal(result.syncStatus, "failed");
  assert.equal(record("clients", "first").meetings[0].time, "10:30");
  assert.throws(() => protectBookings(record("clients", "first"), null), { status: 409 });
  const listing = async () => (await request()).clients.find(c => c.id === "first").meetings[0];
  assert.equal((await listing()).google.syncStatus, "failed");
  assert.doesNotMatch(JSON.stringify([result, await request()]), privateData);
  const coach = { id: "coach-a", role: "coach", pages: ["monitor", "meetings"] };
  const other = (await request("", null, coach)).clients[0].meetings[0];
  assert.deepEqual(other.google, { otherOwner: true });
  const current = { ...booking, revision: 1 };
  await assert.rejects(request("retry", current, coach), { status: 403 });
  assert.equal((await request("retry", current)).syncStatus, "synced");
  assert.equal((await listing()).google.syncStatus, "synced");
  calendar.failNext = true;
  assert.equal((await request("clear", current)).syncStatus, "failed");
  assert.equal((await listing()).time, "");
  assert.equal((await listing()).google.cancelled, true);
  await assert.rejects(request("save", { ...booking, revision: 2 }), { status: 409 });
  assert.equal((await request("retry", { ...booking, revision: 2 })).syncStatus, "synced");
  assert.equal((await listing()).google, undefined);
  assert.doesNotThrow(() => protectBookings(record("clients", "first"), null));
  assert.deepEqual(outbound.map(e => e.cancelled), [false, false, true, true]);
  assert.ok(outbound[0].eventId);
  assert.equal(new Set(outbound.map(e => e.eventId)).size, 1);
  assert.equal(outbound[0].start, today + "T05:00:00.000Z");
  assert.equal(outbound[0].end, today + "T05:30:00.000Z");
  assert.doesNotMatch(JSON.stringify(outbound), privateData);
});
