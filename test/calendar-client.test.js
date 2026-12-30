import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createCalendar } from "../calendar.js";
import { createMeetings } from "../meeting-api.js";
import { istDay } from "../crm-domain.js";

function fixture(origin = "http://127.0.0.1:3000") {
  const owner = { id: "owner", role: "admin", active: 1 };
  const records = new Map(), events = new Map();
  let offline = false;
  const rows = k => [...records.get(k)?.values() || []].map(v => structuredClone(v));
  const record = (k, id) => structuredClone(records.get(k)?.get(id));
  const put = (k, v) => {
    if (!records.has(k)) records.set(k, new Map());
    records.get(k).set(v.id, structuredClone(v));
  };
  const calendar = { id: "work@example.com", summary: "Work", accessRole: "writer" };
  const readOnly = { id: "shared@example.com", summary: "Shared", accessRole: "reader" };
  const env = {
    GOOGLE_CLIENT_ID: "example", GOOGLE_CLIENT_SECRET: "example",
    GOOGLE_REDIRECT_URI: origin + "/api/calendar/callback",
    GOOGLE_CALENDAR_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  };
  const request = async (raw, options) => {
    if (offline) throw new Error("No connection");
    const url = new URL(raw);
    if (url.hostname === "oauth2.googleapis.com")
      return Response.json({
        access_token: "hidden-access", refresh_token: "hidden-refresh", expires_in: 3600,
        scope: "https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events",
      });
    assert.equal(url.hostname, "www.googleapis.com");
    assert.equal(options.headers.Authorization, "Bearer hidden-access");
    if (url.pathname.endsWith("/calendarList")) {
      assert.equal(url.searchParams.get("minAccessRole"), "writer");
      return Response.json(url.searchParams.has("pageToken")
        ? { items: [calendar] }
        : { items: [readOnly], nextPageToken: "another-page" });
    }
    if (url.pathname.includes("/calendarList/"))
      return Response.json(url.pathname.endsWith(encodeURIComponent(calendar.id)) ? calendar : readOnly);
    assert.ok(url.pathname.startsWith("/calendar/v3/calendars/work%40example.com/events"));
    const id = url.pathname.split("/events/")[1];
    if (options.method === "DELETE")
      return new Response(null, {status: events.delete(id) ? 204 : 410});
    const body = JSON.parse(options.body);
    if (options.method === "PUT" && !events.has(id)) return new Response(null, {status:404});
    events.set(id || body.id, body);
    return Response.json({htmlLink:"https://calendar.google.com/event?id=demo"});
  };
  const store = {
    db: { prepare: () => ({
      get: id => owner.active && id === owner.id ? owner : null,
      run: (kind, id) => records.get(kind)?.delete(id),
    }) },
    rows, record, put, body: async req => req.payload,
    fail: (msg, status) => { throw Object.assign(new Error(msg), {status}); },
    audit: () => {},
  };
  const adapter = createCalendar(store, {env, request});
  const host = new URL(origin).host;
  async function call(action, payload, user = owner, base = "/api/meetings/google") {
    let result, cookie;
    const handled = await adapter.route(
      { method: payload ? "POST" : "GET", headers: {host}, payload },
      new URL(origin + base + action),
      user, value => { result = value; },
      {setHeader: (name,value) => { cookie = value; }},
    );
    assert.equal(handled, true);
    return { result, cookie };
  }
  async function initiate() {
    const {result,cookie} = await call("/connect", {label:"My work calendar"});
    const auth = new URL(result.authorizationUrl);
    assert.equal(auth.searchParams.get("redirect_uri"), env.GOOGLE_REDIRECT_URI);
    const callback = new URL(env.GOOGLE_REDIRECT_URI);
    callback.searchParams.set("state",auth.searchParams.get("state"));
    callback.searchParams.set("code","example");
    return {cookie, finish: async () => {
      let location;
      await adapter.callback({headers: {host, cookie:cookie.split(";")[0]}}, callback, {
        writeHead: (status, headers) => { assert.equal(status,303); location = headers.Location; },
        end: () => {},
      });
      return location;
    }};
  }
  return { owner, adapter, events, call, initiate, put, calendar, readOnly,
    store, setOffline: value => { offline = value; } };
}

test("PDC sync uses a writable per-user calendar without sharing sales or coaching details", async () => {
  const {adapter, events, owner, call, initiate, put, calendar, readOnly} = fixture();
  const {cookie,finish} = await initiate();
  assert.match(cookie, /HttpOnly; SameSite=Lax/);
  assert.doesNotMatch(cookie, /Secure/);
  assert.equal(await finish(), "/?calendar=connected#view-meetings");
  await assert.rejects(finish, {status:400});
  put("meetings", {id:"sale", ownerId:owner.id, notes:"Sales notes"});
  const {result} = await call("");
  assert.deepEqual(Object.keys(result).sort(), ["configured","connections"]);
  assert.doesNotMatch(JSON.stringify(result), /hidden-access|hidden-refresh|secret|Sales notes/);
  const connectionId = result.connections[0].id;
  assert.deepEqual((await call("/calendars",{connectionId})).result.calendars, [
    { id: calendar.id, name: calendar.summary },
  ]);
  await assert.rejects(call("/select",{connectionId,calendarId:readOnly.id}),{status:403});
  await assert.rejects(call("/select",{connectionId,calendarId:calendar.id},{...owner,id:"other"}),{status:404});
  await assert.rejects(call("/meeting",{connectionId}),{status:404});
  await assert.rejects(call("",undefined,{id:"seller",role:"salesperson"}),{status:403});
  const m = {
    eventId:"pdc010203", connectionId, title:"PDC consultation",
    start:"2026-10-25T04:30:00.000Z", end:"2026-10-25T05:00:00.000Z",
    notes:"Private", phone:"000", attendees:["guest@example.com"],
  };
  const sync = (data=m) => adapter.syncClientMeeting(owner,data);
  await assert.rejects(sync(), {status:400});
  await call("/select", {connectionId,calendarId:calendar.id});
  await assert.rejects(sync({...m,eventId:"invalid/path"}), {status:400});
  await assert.rejects(sync({...m,end:m.start}), {status:400});
  assert.match((await sync()).googleUrl, /^https:\/\/calendar\.google\.com\//);
  const body = events.get(m.eventId);
  assert.deepEqual(Object.keys(body).sort(),["end","id","start","summary","visibility"]);
  assert.equal(body.visibility,"private");
  assert.equal(body.start.timeZone,"Asia/Kolkata");
  await sync({...m,title:"Rescheduled"});
  assert.equal(events.size,1);
  assert.equal(events.get(m.eventId).summary,"Rescheduled");
  const link = {id:"internal-link", ownerId:owner.id, clientId:"client", connectionId,
    eventId:m.eventId, cancelled:false, syncStatus:"synced"};
  put("clientCalendar",link);
  for (const path of ["/api/calendar", "/api/meetings/google"]) {
    await assert.rejects(call("/disconnect",{connectionId},owner,path),{status:409});
    await assert.rejects(call("/select",{connectionId,calendarId:"other"},owner,path),{status:409});
  }
  assert.doesNotMatch(JSON.stringify((await call("",undefined,owner,"/api/calendar")).result),/internal-link|pdc010203/);
  put("clientCalendar",{...link,cancelled:true,syncStatus:"failed"});
  await assert.rejects(call("/disconnect",{connectionId}),{status:409});
  await sync({...m,cancelled:true});
  await sync({...m,cancelled:true});
  assert.equal(events.size,0);
  put("clientCalendar",{...link,cancelled:true});
  await call("/disconnect",{connectionId});
  assert.equal((await call("")).result.connections.length,0);
});

test("PDC OAuth respects the originating page, current grants and secure callback host", async () => {
  const {owner,initiate} = fixture("https://example.com");
  const {cookie,finish} = await initiate();
  assert.match(cookie, /; Secure/);
  owner.role = "salesperson";
  owner.pages = ["operations"];
  await assert.rejects(finish,{status:403});
  assert.equal((await fixture("http://example.com").call("")).result.configured,false);
});

test("a coach can use the Meetings calendar only with its own page grant", async () => {
  const {owner,call,initiate,adapter} = fixture();
  owner.role = "coach";
  owner.pages = ["monitor"];
  await assert.rejects(call(""), {status:403});
  owner.pages.push("meetings");
  await assert.rejects(call("",undefined,owner,"/api/calendar"), {status:403});
  assert.equal(await (await initiate()).finish(), "/?calendar=connected#view-meetings");
  const {result} = await call("");
  assert.equal(result.connections.length, 1);
  assert.deepEqual((await call("",undefined,{...owner,id:"other"})).result.connections, []);
  const oldLogin = structuredClone(owner);
  owner.pages = ["monitor"];
  await assert.rejects(adapter.syncClientMeeting(oldLogin,{connectionId:result.connections[0].id}), {status:403});
});

test("PDC client booking survives a Google outage and retries without duplicate events", async () => {
  const {owner,adapter,events,store,setOffline,calendar,call,initiate} = fixture();
  const meetings = createMeetings({
    ...store, transaction:fn=>fn(), monitoring:{canSeeClient:()=>true}, calendar:adapter,
  });
  await (await initiate()).finish();
  const connectionId = (await call("")).result.connections[0].id;
  await call("/select",{connectionId, calendarId:calendar.id});
  const today = istDay(Date.now());
  const clientId = "test-client";
  store.put("clients",{id:clientId,name:"Demo Client",status:"Active",startDate:today,planMonths:3});
  async function change(action,data) {
    let result;
    const revision = store.record("clients",clientId).revision || 0;
    await meetings.route({method:"POST",payload:{clientId,slot:0,revision,...data}},
      new URL("https://example.com/api/meetings/"+action),owner,value=>{ result=value; });
    return result;
  }
  const booking = {connectionId,date:today,time:"11:00",duration:45,status:"Pending"};
  setOffline(true);
  assert.equal((await change("save",booking)).syncStatus,"failed");
  assert.equal(store.record("clients",clientId).meetings[0].time,"11:00");
  const eventId = store.rows("clientCalendar")[0].eventId;
  setOffline(false);
  assert.equal((await change("retry")).syncStatus,"synced");
  assert.equal(events.get(eventId).start.dateTime, today + "T05:30:00.000Z");
  assert.equal((await change("save",{...booking,time:"13:30"})).syncStatus,"synced");
  assert.equal(events.size,1);
  assert.equal(events.get(eventId).end.dateTime,today + "T08:45:00.000Z");
  assert.equal((await change("unlink")).syncStatus,"synced");
  assert.equal(events.size,0);
  assert.equal(store.record("clients",clientId).meetings[0].time,"13:30");
  await call("/disconnect",{connectionId});
});
