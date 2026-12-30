import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { createMonitoring } from "../monitoring-api.js";

const date = "2026-12-30"; // Wednesday
const base = { clientId: "one", date };
const photo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRzsAAAAASUVORK5CYII=";
const form = { exercise: 60, support: 5, energy: 4, water: 2.5, diet: 85, sleep: 5, comments: "Got outside" };
const survey = { weekStart: "2026-12-28", weight: 72.5, satisfaction: 3, support: 5,
  review: "Great plan", comments: "Please call after work." };

function fixture(t, quota = "1") {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(date + "T21:31:00+05:30") });
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE records(kind TEXT, id TEXT, data TEXT, PRIMARY KEY(kind,id));
    CREATE TABLE users(id TEXT PRIMARY KEY, role TEXT, name TEXT, active INTEGER);
  `);
  const put = (kind, x) => db.prepare(`INSERT INTO records VALUES(?,?,?)
    ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data`).run(kind, x.id, JSON.stringify(x));
  const rows = (kind) => db.prepare("SELECT data FROM records WHERE kind=?")
    .all(kind).map(r => JSON.parse(r.data));
  const record = (kind, id) => rows(kind).find(row => row.id === id);
  const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
  function transaction(fn) {
    db.exec("BEGIN");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  const users = {};
  for (const id of ["admin", "manager", "coach", "teamleader", "nutritionist", "salesperson", "finance", "other"]) {
    const role = id === "other" ? "coach" : id;
    users[id] = { id, role, name: id + " name", active: true };
    db.prepare("INSERT INTO users VALUES(?,?,?,1)").run(id, role, users[id].name);
  }
  for (const id of ["one", "two"]) put("clients", {
    id, name: id, startDate: "2026-12-01", endDate: "2027-01-12", status: "Active",
    nutritionist: id === "one" ? users.nutritionist.name : "", phone: "9999999999",
  });
  const audit = [], deliveries = [];
  const previous = process.env.MONITOR_PHOTO_LIMIT_MB;
  process.env.MONITOR_PHOTO_LIMIT_MB = quota;
  const startMonitoring = () => createMonitoring({
    db, put, rows, record, transaction, fail, body: req => req.input,
    audit: (user, action, id) => audit.push([user.id, action, id]),
    onAlerts: alerts => deliveries.push(alerts),
  });
  let monitor;
  try {
    monitor = startMonitoring();
  } finally {
    if (previous == null) delete process.env.MONITOR_PHOTO_LIMIT_MB;
    else process.env.MONITOR_PHOTO_LIMIT_MB = previous;
  }
  // Route through both authentication modes. When a link is supplied, retain
  // an admin session to test that the link always takes precedence.
  async function request(role = "admin", action = "", input, token) {
    const url = new URL("http://localhost/api/monitor" + (action ? "/" + action : ""));
    const headers = token ? { authorization: "Bearer " + token } : {};
    const req = { method: input ? "POST" : "GET", input, headers };
    let result;
    const res = {
      writeHead(status, headers) {
        assert.equal(status, 200);
        assert.match(headers["Cache-Control"], /no-store/);
      },
      end(value) { result = value; },
    };
    const handled = await monitor.route(req, url, users[role], v => { result = v; }, res);
    assert.equal(handled, true);
    return result;
  }
  async function issue() {
    await request("manager", "profile", { ...base, consent: true });
    return (await request("manager", "issue-link", base)).token;
  }
  const client = (day) => monitor.snapshot(users.admin, day).clients.find(c => c.id === base.clientId);
  return { db, monitor, request, users, record, put, audit, deliveries, issue, client, startMonitoring };
}

test("pausing and stopping freeze days, block staff check-ins and revoke both private links", async t => {
  const { request, client, issue, record, db, monitor, users } = fixture(t);
  const token = await issue();
  const formToken = (await request("manager","issue-form-link",base)).token;
  const pause = { ...base, action:"pause", expectedState:"active" };
  await assert.rejects(request("nutritionist","service",pause), { status:403 });
  await assert.rejects(request("admin","service",{...pause,date:"2026-12-29"}), { status:400 });
  await request("manager","service",pause);
  await assert.rejects(request("admin","service",pause), { status:409 });
  assert.equal(client().active,false);
  assert.equal(client().profile.paused,true);
  assert.equal(client().status,"Paused");
  assert.deepEqual(client().alerts,[]);
  assert.equal(record("clients","one").revision,1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM monitor_tracking WHERE client='one'").get().n,0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM monitor_alerts WHERE client='one' AND closed IS NULL").get().n,0);
  const revoked = async () => {
    await assert.rejects(request("guest","weekly-form",null,formToken), { status:401 });
    await assert.rejects(request("guest","",null,token), { status:401 });
  };
  await revoked();
  const blocked = async () => {
    for (const action of ["meal","weekly","feedback","followup"])
      await assert.rejects(request("admin",action,{...base,date:"2026-12-29"}), { status:409 });
    await assert.rejects(request("manager","profile",{...base,startWeight:50,paused:false}), { status:409 });
    assert.deepEqual(monitor.snapshot(users.nutritionist).followups,[]);
    assert(!monitor.tick().some(a => a.clientId === "one"));
  };
  await blocked();
  t.mock.timers.tick(2 * 86_400_000);
  const change = (action,expectedState) => request("admin","service",{clientId:"one",action,expectedState});
  await change("stop","paused");
  assert.equal(client().status,"Stopped");
  await blocked();
  await assert.rejects(request("admin","profile",{...base,paused:false}), { status:409 });
  await assert.rejects(change("resume","paused"), { status:409 });
  t.mock.timers.tick(3 * 86_400_000);
  const {service} = client();
  assert.deepEqual([service.elapsed,service.total,service.remaining,service.since],[30,43,13,date]);
  await change("resume","stopped");
  assert.equal(record("clients","one").revision,3);
  assert.equal(client().status,"Active");
  assert.equal(client().profile.paused,false);
  assert.equal(client().endDate,"2027-01-17");
  assert.equal(client().service.elapsed,30);
  assert.equal(client().service.total,43);
  assert.equal(client().inactiveDays,1);
  assert.equal(client("2026-12-31").service.state,"paused");
  assert.equal(client("2027-01-01").service.state,"stopped");
  assert.equal(client("2027-01-01").active,false);
  assert.deepEqual(monitor.snapshot(users.nutritionist).followups,[]);
  await assert.rejects(request("manager","weekly",{...base,date:"2027-01-01",weight:60}), { status:409 });
  await revoked();
  t.mock.timers.tick(86_400_000);
  monitor.tick();
  assert.equal(client().service.elapsed,31);
  assert.deepEqual(monitor.snapshot(users.nutritionist).followups.map(f=>f.date),["2027-01-04"]);
});

test("client edits cannot forge service history, and a derived plan extends on resume", async t => {
  const { monitor, record, users, put, client, request } = fixture(t);
  const save = change => {
    const old = record("clients","one");
    put("clients",monitor.reconcileClient({...old,...change},old,users.admin));
  };
  save({ planMonths:2, endDate:undefined, servicePeriods:[{from:"2026-12-01",to:null,state:"paused"}] });
  assert.equal(client().endDate,"2027-01-31");
  assert.equal(client().service.total,62);
  assert.deepEqual(client().servicePeriods,[]);
  save({ status:"Stopped" });
  await request("admin","profile",{...base,consent:false});
  assert.throws(() => save({ status:"Completed" }), {status:409});
  save({ status:undefined, servicePeriods:[], service:{state:"active"},
    startDate:"2026-11-01", endDate:"2027-02-15", planMonths:4 });
  assert.equal(client().service.elapsed,30);
  assert.equal(client().planMonths,2);
  assert.equal(client().endDate,"2027-01-31");
  assert.equal(client().status,"Stopped");
  assert.equal(client().profile.paused,true);
  assert.deepEqual(client().servicePeriods,[{from:date,to:null,state:"stopped"}]);
  t.mock.timers.tick(3 * 86_400_000);
  save({ status:"Active" });
  assert.equal(client().service.elapsed,30);
  assert.equal(client().service.total,62);
  assert.equal(client().endDate,"2027-02-03");
  save({ status:"Paused" });
  save({ status:"Active" });
  assert.equal(client().endDate,"2027-02-03");
  assert.equal(client().servicePeriods.length,1);
});

test("legacy profile and client pauses migrate once, using the first known IST date", t => {
  const { db, record, put, client, startMonitoring } = fixture(t);
  db.prepare("INSERT INTO monitor_profiles(client,data) VALUES(?,?)")
    .run("one",JSON.stringify({paused:true,goal:"Retain this"}));
  put("clients",{...record("clients","two"),status:"Paused"});
  startMonitoring();
  assert.equal(client().status,"Paused");
  assert.equal(client().profile.goal,"Retain this");
  assert.equal(client().service.since,date);
  assert.equal(record("clients","two").servicePeriods[0].from,date);
  t.mock.timers.tick(2 * 86_400_000);
  startMonitoring();
  assert.equal(client().service.elapsed,30);
  assert.equal(client().service.since,date);
  assert.equal(record("clients","one").revision,1);
});

test("a weekly deadline during a pause does not become a late alert or Sunday follow-up", async t => {
  const { request, monitor, users, client } = fixture(t);
  await request("manager","settings",{weightDay:4,formDay:5});
  await request("manager","service",{clientId:"one",action:"pause"});
  t.mock.timers.tick(3 * 86_400_000); // Saturday
  await request("manager","service",{clientId:"one",action:"resume"});
  assert.deepEqual(client().alerts.map(a => a.type),["morning","afternoon","evening","feedback"]);
  t.mock.timers.tick(2 * 86_400_000); // Monday
  monitor.tick();
  const tasks = monitor.snapshot(users.nutritionist).followups;
  assert.deepEqual(tasks.map(task=>task.date),["2027-01-02","2027-01-03"]);
  assert.deepEqual(tasks.at(-1).missing,["morning","afternoon","evening","feedback"]);
});

test("only managers or assigned staff can read and update authorized clients", async t => {
  const { request, monitor, users, db, record, client } = fixture(t);
  const count = u => monitor.snapshot(u).clients.length;
  assert.equal(count(users.admin), 2);
  assert.equal(count(users.nutritionist), 1);
  assert.equal(count(users.coach), 0);
  for (const role of ["finance", "salesperson"]) await assert.rejects(request(role), { status: 403 });
  await assert.rejects(request("guest"), { status: 401 });
  await assert.rejects(request("manager", "profile", { ...base, coachId: "finance" }), { status: 400 });
  await request("manager", "profile", {
    ...base, coachId: "coach", leaderId: "teamleader", goal: "Walk", targetWeight: 63,
  });
  assert.equal(client().profile.goal, "Walk");
  assert.equal(client().profile.targetWeight, 63);
  assert.equal(count(users.coach), 1);
  assert.equal(count(users.teamleader), 1);
  assert.equal(count(users.other), 0);
  const assignedLog = monitor.snapshot(users.coach).reminderLog;
  assert(assignedLog.length && assignedLog.every(event => event.clientId === "one"));
  assert.deepEqual(monitor.snapshot(users.other).reminderLog, []);
  await assert.rejects(request("other", "weekly", { ...base, weight: 63 }), { status: 403 });
  for (const action of ["settings", "profile", "issue-link", "revoke-link"])
    await assert.rejects(request("coach", action, base), { status: 403 });
  db.exec("INSERT INTO users VALUES('duplicate','nutritionist','nutritionist name',1)");
  assert.equal(count(users.nutritionist), 0);
  await request("manager", "profile", { ...base, nutritionistId: "nutritionist" });
  assert.equal(count(users.nutritionist), 1);
  await request("manager", "profile", { ...base, nutritionistId: "" });
  assert(!monitor.canSeeClient(users.nutritionist, record("clients", "one")));
  assert.equal(client().nutritionist, "");
});

test("portal links are private, scoped, replaceable and revoked on pause or consent withdrawal", async t => {
  const { db, monitor, request, audit, issue } = fixture(t);
  await assert.rejects(request("admin", "issue-link", base), { status: 400 });
  const token = await issue();
  const hash = createHash("sha256").update(token).digest("hex");
  assert(monitor.activePortal("one", hash));
  const view = await request("admin", "", null, token);
  assert.equal(view.role, "client");
  assert.equal(view.clients.length, 1);
  assert.equal(view.clients[0].phone, "");
  assert.deepEqual(view.users, []);
  assert.deepEqual(view.reminderLog, []);
  assert(!JSON.stringify(view).includes(hash));
  assert(!JSON.stringify(db.prepare("SELECT * FROM monitor_profiles").all()).includes(token));
  for (const action of ["feedback", "profile", "settings"])
    await assert.rejects(request("admin", action, base, token), { status: 403 });
  await assert.rejects(request("admin", "weekly", { ...base, clientId: "two", weight: 69 }, token), { status: 403 });
  await assert.rejects(request("admin", "weekly", { ...base, date: "2026-12-29", weight: 69 }, token), { status: 400 });
  const next = await issue();
  await assert.rejects(request("admin", "", null, token), { status: 401 });
  await request("manager", "revoke-link", base);
  await assert.rejects(request("admin", "", null, next), { status: 401 });
  const paused = await issue();
  await request("admin", "profile", { ...base, paused: true });
  await request("admin", "profile", { ...base, paused: false });
  await assert.rejects(request("admin", "", null, paused), { status: 401 });
  const withdrawn = await issue();
  await request("admin", "profile", { ...base, consent: false });
  await assert.rejects(request("admin", "", null, withdrawn), { status: 401 });
  assert(audit.some(([, action]) => action === "monitor_consent_recorded"));
  assert(audit.some(([, action]) => action === "monitor_consent_withdrawn"));
  const expiring = await issue();
  t.mock.timers.tick(14 * 86_400_000);
  await assert.rejects(request("admin", "", null, expiring), { status: 401 });
});

test("weekly form links only grant feedback submission and remain independent of portal links", async t => {
  const { request, issue, db, client, audit } = fixture(t);
  const read = token => request("admin", "weekly-form", null, token);
  const create = () => request("manager", "issue-form-link", base);
  await assert.rejects(create(), { status: 400 });
  const portal = await issue();
  for (const action of ["issue-form-link", "revoke-form-link"]) {
    await assert.rejects(request("nutritionist", action, base), { status: 403 });
    await assert.rejects(request("admin", action, base, portal), { status: 403 });
  }
  const { token, expiresAt } = await create();
  assert.equal(client().profile.formLinkExpiresAt, expiresAt);
  assert(!("formLinkExpiresAt" in (await request("nutritionist")).clients[0].profile));
  assert(!("formLinkExpiresAt" in (await request("admin", "", null, portal)).clients[0].profile));
  assert(!JSON.stringify(db.prepare("SELECT * FROM monitor_form_links").all()).includes(token));
  assert(!JSON.stringify(audit).includes(token));
  assert.deepEqual(await read(token), { name: "one", date, weekStart: survey.weekStart, completed: false });
  for (const invalid of [undefined, portal]) await assert.rejects(read(invalid), { status: 401 });
  await assert.rejects(request("admin", "", null, token), { status: 401 });
  await assert.rejects(request("admin", "weekly", { ...base, weight: 75 }, token), { status: 401 });
  await assert.rejects(request("admin", "issue-link", base, token), { status: 401 });
  const replacement = await create();
  await assert.rejects(read(token), { status: 401 });
  assert.equal((await request("admin", "", null, portal)).role, "client");
  await request("admin", "revoke-link", base);
  assert.equal((await read(replacement.token)).name, "one");
  await request("admin", "revoke-form-link", base);
  assert.equal(client().profile.formLinkExpiresAt, null);
  await assert.rejects(read(replacement.token), { status: 401 });
});

test("weekly form links expire at the earlier of 30 days and plan end, and cannot survive pause, withdrawal or deletion", async t => {
  const { request, db, put, record } = fixture(t);
  const create = async () => {
    await request("admin", "profile", { ...base, consent: true });
    return request("admin", "issue-form-link", base);
  };
  const read = token => request("guest", "weekly-form", null, token);
  const paused = await create();
  assert.equal(paused.expiresAt, new Date("2027-01-13T00:00:00+05:30").toISOString());
  await request("manager", "profile", { ...base, paused: true });
  await assert.rejects(create(), { status: 400 });
  await request("manager", "profile", { ...base, paused: false });
  await assert.rejects(read(paused.token), { status: 401 });
  const withdrawn = await create();
  await request("admin", "profile", { ...base, consent: false });
  await request("admin", "profile", { ...base, consent: true });
  await assert.rejects(read(withdrawn.token), { status: 401 });
  put("clients", { ...record("clients", "one"), endDate: "2027-06-30" });
  const lasting = await create();
  t.mock.timers.tick(30 * 86400000 - 1);
  assert.equal((await read(lasting.token)).name, "one");
  t.mock.timers.tick(1);
  await assert.rejects(read(lasting.token), { status: 401 });
  const last = await create();
  db.exec("DELETE FROM records WHERE kind='clients' AND id='one'");
  assert.equal(db.prepare("SELECT count(*) AS n FROM monitor_form_links").get().n, 0);
  await assert.rejects(read(last.token), { status: 401 });
});

test("weight and feedback are saved atomically once per IST week, and manual corrections keep the review", async t => {
  const { request, client, audit } = fixture(t);
  await request("manager", "profile", { ...base, consent: true });
  const { token } = await request("manager", "issue-form-link", base);
  const read = () => request("guest", "weekly-form", null, token);
  const submit = input => request("guest", "weekly-form", input, token);
  await request("manager", "settings", { weightDay: 3, formDay: 3 });
  const alerts = () => client().alerts.map(a => a.type).filter(type => ["form","weight"].includes(type));
  assert.deepEqual(alerts(), ["weight", "form"]);
  await request("nutritionist", "weekly", { ...base, weight: 73, expectedWeight: null });
  assert.equal(client().weeks[0].weightSource, "manual");
  assert.deepEqual(alerts(), ["form"]);
  for (const patch of [{weight:undefined}, {weight:0}, {weight:501}, {satisfaction:undefined}, {satisfaction:6},
    {support:undefined}, {support:false}, {support:0}, {diet:101}, {energy:5.5}, {sleep:0},
    {exercise:-1}, {water:21}, {review:"x".repeat(2001)}, {comments:"x".repeat(3001)},
    {clientId:"two"}, {date}, {source:"manual"}]) {
    await assert.rejects(submit({ ...survey, ...patch }), { status: 400 });
  }
  assert.equal(client().weeks[0].weight, 73);
  assert.equal(client().weeks[0].completed, false);
  assert.deepEqual(await submit(survey), {ok:true});
  assert.deepEqual(await read(), { name:"one", date, weekStart:survey.weekStart, completed:true });
  assert.deepEqual(alerts(), []);
  assert.equal(client().weeks[0].formSource, "client");
  assert.equal(client().weeks[0].weightSource, "client");
  assert.equal(client().weeks[0].weightBy, "Client");
  assert.equal(client().weeks[0].weight, 72.5);
  assert.equal(client().weeks[0].diet, undefined);
  assert.equal(client().weeks[0].satisfaction, 3);
  assert.equal(client().weeks[0].support, 5);
  assert(audit.some(([actor, action]) => actor === "client:one" && action === "monitor_weekly_form"));
  await assert.rejects(submit({ ...survey, weight: 66 }), { status: 409 });
  for (const expectedWeight of [null, 73])
    await assert.rejects(request("nutritionist", "weekly", { ...base, expectedWeight, weight: 70 }), { status: 409 });
  assert.equal(client().weeks[0].weight, 72.5);
  await request("nutritionist", "weekly", { ...base, weight: 72.1, expectedWeight: 72.5 });
  const corrected = client().weeks[0];
  assert.equal(corrected.weight, 72.1);
  assert.equal(corrected.weightSource, "manual");
  assert.equal(corrected.weightBy, "nutritionist name");
  assert.equal(corrected.formSource, "client");
  assert.equal(corrected.review, survey.review);
  assert.equal(corrected.comments, survey.comments);
  await request("admin", "weekly", { ...base, review: "Updated review" });
  assert.equal(client().weeks[0].review, "Updated review");
  assert.equal(client().weeks[0].diet, undefined);
  assert.equal(client().weeks[0].weight, 72.1);

  t.mock.timers.tick(Date.parse("2027-01-04T00:00:00+05:30") - Date.now() - 1);
  assert.equal((await read()).completed, true);
  t.mock.timers.tick(1);
  assert.equal((await read()).completed, false);
  await assert.rejects(submit(survey), { status: 409 });
  assert.equal(client().weeks.length, 1);
  const nextDate = "2027-01-04";
  await request("nutritionist", "weekly", { ...base, date: nextDate, weight: survey.weight });
  await submit({ ...form, ...survey, weekStart: nextDate });
  const next = client().weeks[1];
  assert.equal(next.weekStart, nextDate);
  assert.equal(next.weightSource, "manual", "An identical submitted weight keeps the original source");
  assert.equal(next.formSource, "client");
  assert.equal(next.diet, form.diet);
});

test("weekly corrections cannot replace later entries from a historical date", async t => {
  const { request, issue, client } = fixture(t);
  const portal = await issue();
  const {token} = await request("admin", "issue-form-link", base);
  await request("admin", "weekly", { ...base, ...form, review: "Full check-in", weight: 71.5 }, portal);
  assert.equal((await request("guest", "weekly-form", null, token)).completed, true);
  await assert.rejects(request("guest", "weekly-form", survey, token), {status:409});
  const earlier = { ...base, date: "2026-12-29" };
  await assert.rejects(request("admin", "weekly", { ...earlier, weight: 71 }), {status:409});
  await assert.rejects(request("admin", "weekly", { ...earlier, ...form }), {status:409});
  assert.equal(client().weeks[0].review, "Full check-in");
  assert.equal(client().weeks[0].weight, 71.5);
});

test("photo access requires client scope and consent and is purged with client data", async t => {
  const { db, request, client, issue } = fixture(t);
  const meal = { ...base, slot: "morning" };
  await assert.rejects(request("manager", "meal", { ...meal, photo }), { status: 400 });
  const token = await issue();
  await assert.rejects(request("admin", "meal", meal, token), { status: 400 });
  await assert.rejects(request("admin", "meal", { ...meal, photo: "data:image/png;base64,YWJjZA==" }, token), { status: 400 });
  await request("admin", "meal", { ...meal, photo }, token);
  const entry = client().days[0].meals.morning;
  assert.equal(entry.source, "client");
  const path = "photo/" + entry.photoId;
  const bytes = await request("admin", path, null, token);
  assert.equal(Buffer.from(bytes).toString("base64"), photo.split(",")[1]);
  await assert.rejects(request("other", path), { status: 404 });
  await assert.rejects(request("nutritionist", "meal", meal), { status: 409 });
  await request("manager", "profile", { ...base, consent: false });
  await assert.rejects(request("nutritionist", path), { status: 403 });
  await request("nutritionist", "weekly", { ...base, weight: 75 });
  db.exec("DELETE FROM records WHERE kind='clients' AND id='one'");
  for (const table of ["photos", "profiles", "days", "weeks", "alerts", "tracking", "followups"])
    assert.equal(db.prepare("SELECT count(*) AS n FROM monitor_" + table + " WHERE client='one'").get().n, 0);
});

test("photo quota errors roll back safely and manual logging still works", async t => {
  const { request, client, issue } = fixture(t, "0");
  const token = await issue();
  const meal = { ...base, slot: "morning" };
  await assert.rejects(request("admin", "meal", { ...meal, photo }, token), { status: 507 });
  assert.deepEqual(client().days, []);
  await request("nutritionist", "meal", meal);
  assert.equal(client().days[0].meals.morning.source, "staff");
});

test("weekly weight and form history remain independent and use Monday weeks", async t => {
  const { request, issue, client } = fixture(t);
  const token = await issue();
  await request("nutritionist", "weekly", { ...base, date: "2026-12-28", weight: 71.5 });
  await request("admin", "weekly", { ...base, ...form }, token);
  const earlier = client("2026-12-29").weeks[0];
  assert.equal(earlier.weekStart, "2026-12-28");
  assert.equal(earlier.weight, 71.5);
  assert(!earlier.completed);
  assert.equal(client().weeks[0].weight, 71.5);
  await request("nutritionist", "weekly", { ...base, weight: 72 });
  const week = client().weeks[0];
  assert.equal(week.weight, 72);
  assert.equal(week.comments, form.comments);
  assert.equal(week.satisfaction, undefined, "Old feedback is not a satisfaction rating");
  assert(week.completed);
  for (const change of [{ weight: 0 }, { energy: 0 }, { diet: 101 }, { exercise: 0.5 }, { date: "2026-12-31", weight: 50 }])
    await assert.rejects(request("nutritionist", "weekly", { ...base, ...change }), { status: 400 });
});

test("weekly satisfaction is independent of support and weight, and invalid forms save neither part", async t => {
  const { request, issue, client, db } = fixture(t);
  const token = await issue();
  const submit = (changes) => request("admin", "weekly", { ...base, ...form, ...changes }, token);
  await submit({ weight: 72, satisfaction: 2 });
  const stored = () => JSON.parse(db.prepare("SELECT data FROM monitor_weeks WHERE client='one'").get().data);
  const initial = stored();
  assert.equal(initial.form.satisfaction, 2);
  assert.equal(initial.form.support, 5);
  assert.equal(initial.measurement.weight, 72);
  assert.equal(client().weeks[0].satisfaction, 2);
  assert.equal((await request("admin", "", undefined, token)).clients[0].weeks[0].satisfaction, 2);

  for (const satisfaction of [0, 6, 1.5, "", null, true, "bad"]) {
    await assert.rejects(submit({ weight: 70, satisfaction }), { status: 400 });
    assert.deepEqual(stored(), initial);
  }
  t.mock.timers.tick(60_000);
  await request("nutritionist", "weekly", { ...base, ...form, weight: 72, support: 3 });
  assert.deepEqual(stored().measurement, initial.measurement, "An unchanged weight keeps its timestamp and author");
  assert.equal(client().weeks[0].satisfaction, 2, "Legacy updates preserve a submitted rating");
  await request("nutritionist", "weekly", { ...base, satisfaction: 5 });
  await request("nutritionist", "weekly", { ...base, weight: 71 });
  assert.equal(client().weeks[0].satisfaction, 5);
  assert.equal(client().weeks[0].support, 3);
});

test("IST alerts escalate, de-duplicate, close and reroute when staff become inactive", async t => {
  const { request, client, db, deliveries, monitor } = fixture(t);
  await request("admin", "profile", { ...base, coachId: "coach", leaderId: "teamleader" });
  await request("admin", "settings", { weightDay: 3, formDay: 3 });
  const due = () => client().alerts.map(a => a.type);
  assert.deepEqual(due(), ["morning", "afternoon", "evening", "feedback", "weight", "form", "inactive"]);
  assert.equal(client().alerts.at(-1).level, "admin");
  const scan = instant => monitor.tick(new Date(instant + "+05:30")).filter(a => a.clientId === "one");
  assert.deepEqual(scan("2026-12-01T10:29:00"), []);
  assert.deepEqual(scan("2026-12-01T10:30:00").map(a => a.type), ["morning"]);
  assert.equal(scan("2026-12-02T21:00:00").at(-1).ownerId, "teamleader");
  await request("coach", "meal", { ...base, slot: "morning" });
  await request("coach", "feedback", { ...base, slot: "morning", text: "Thanks" });
  await request("coach", "meal", { ...base, slot: "afternoon" });
  assert.deepEqual(due(), ["evening", "weight", "form"]);
  await request("manager", "settings", { feedbackMode: "meal" });
  assert.deepEqual(due(), ["evening", "feedback", "weight", "form"]);
  await request("nutritionist", "weekly", { ...base, weight: 71.5 });
  await request("nutritionist", "weekly", { ...base, ...form });
  assert.deepEqual(due(), ["evening", "feedback"]);
  assert(deliveries.at(-1).some(a => a.ownerId === "coach" && a.type === "feedback"));
  db.exec("UPDATE users SET active=0 WHERE id='coach'");
  assert.equal(client().alerts[0].ownerId, "nutritionist");
  monitor.tick();
  const events = () => db.prepare("SELECT * FROM monitor_alerts WHERE client='one' ORDER BY id").all();
  const before = events();
  assert.equal(before.filter(e => !e.closed).length, 2);
  monitor.tick();
  assert.deepEqual(events(), before);
  await request("manager", "profile", { ...base, paused: true });
  assert.deepEqual(due(), []);
  assert(events().every(e => e.closed));
});

test("midnight preserves unfinished days in a scoped staff queue and records manual follow-up", async t => {
  const { request, issue, monitor, db, audit } = fixture(t);
  const token = await issue();
  await request("manager", "profile", { ...base, coachId: "coach" });
  await request("coach", "meal", { ...base, slot: "morning" });
  t.mock.timers.tick(149 * 60_000 - 1); // 23:59:59.999 IST
  monitor.tick();
  assert.deepEqual((await request("coach")).followups, []);
  t.mock.timers.tick(1);
  monitor.tick();
  monitor.tick();
  const tasks = (await request("coach")).followups;
  assert.deepEqual(tasks, [{ ...base, missing: ["afternoon", "evening", "feedback"] }]);
  assert.equal((await request()).followups.length, 2);
  assert.deepEqual((await request("other")).followups, []);
  assert(!("followups" in await request("admin", "", null, token)));
  assert(!("followups" in monitor.snapshot({ role: "admin" }, date)));
  await assert.rejects(request("admin", "followup", base, token), { status: 403 });
  await assert.rejects(request("other", "followup", base), { status: 403 });
  await assert.rejects(request("coach", "followup", { ...base, note: "x".repeat(1001) }), { status: 400 });
  await request("coach", "followup", { ...base, note: "Called client" });
  await assert.rejects(request("coach", "followup", base), { status: 409 });
  assert.deepEqual((await request("coach")).followups, []);
  assert.equal((await request("coach")).followupHistory[0].note,"Called client");
  assert.deepEqual((await request("other")).followupHistory,[]);
  assert(!("followupHistory" in await request("admin","",null,token)));
  const task = db.prepare("SELECT * FROM monitor_followups WHERE client='one'").get();
  assert.equal(task.actor, "coach");
  assert.equal(task.note, "Called client");
  assert(task.closed);
  assert(audit.some(([actor, action]) => actor === "coach" && action === "monitor_followup"));
});

test("catch-up consolidates Sunday tasks and clears late meals, reviews, weights and forms", async t => {
  const { request, monitor, users } = fixture(t);
  const sunday = { ...base, date: "2027-01-03" };
  const tasks = () => monitor.snapshot(users.nutritionist).followups;
  await request("manager", "settings", { feedbackMode: "meal" });
  // No scans until Monday. The first monitored date was Wednesday.
  t.mock.timers.tick(5 * 86_400_000);
  monitor.tick();
  assert.equal(tasks().length, 5);
  assert.deepEqual(tasks()[0], { ...base, missing: ["morning", "afternoon", "evening"] });
  assert.deepEqual(tasks().at(-1), { ...sunday, missing: ["morning", "afternoon", "evening", "weight", "form"] });
  await request("manager", "settings", { feedbackMode: "daily" });
  for (const slot of ["morning", "afternoon", "evening"])
    await request("nutritionist", "meal", { ...sunday, slot });
  assert.deepEqual(tasks().at(-1).missing, ["feedback", "weight", "form"]);
  for (const slot of ["morning", "afternoon", "evening"])
    await request("nutritionist", "feedback", { ...sunday, slot, text: "Reviewed" });
  assert.deepEqual(tasks().at(-1).missing, ["weight", "form"]);
  await request("nutritionist", "weekly", { ...base, weight: 68 });
  assert.deepEqual(tasks().at(-1).missing, ["form"]);
  await request("nutritionist", "weekly", { ...sunday, ...form });
  assert.equal(tasks().length, 4);
  assert(!tasks().some(task => task.date === sunday.date));
});

test("follow-ups skip paused days, exclude archived clients and bound long outages", async t => {
  const { monitor, request, put, record, users, db } = fixture(t);
  const tasks = () => monitor.snapshot(users.nutritionist).followups;
  put("clients", { ...record("clients", "one"), endDate: "2027-06-30" });
  monitor.tick();
  await request("admin", "profile", { ...base, paused: true });
  t.mock.timers.tick(2 * 86_400_000);
  await request("admin", "profile", { ...base, paused: false });
  assert.deepEqual(tasks(), []);
  t.mock.timers.tick(86_400_000);
  monitor.tick();
  assert.deepEqual(tasks().map(task => task.date), ["2027-01-01"]);
  t.mock.timers.tick(60 * 86_400_000);
  monitor.tick();
  assert.equal(tasks().length, 1 + 31);
  put("clients", { ...record("clients", "one"), lifecycle: "old" });
  monitor.tick();
  assert.deepEqual(tasks(), []);
  await assert.rejects(request("admin", "followup", { ...base, date: "2027-01-01" }), { status: 400 });
  db.exec("DELETE FROM records WHERE kind='clients' AND id='one'");
  assert.equal(db.prepare("SELECT count(*) AS n FROM monitor_followups WHERE client='one'").get().n, 0);
});
