import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createCalendar } from "../calendar.js";

test("sales logins respect per-page access, assigned leads, team scope and CallFlow revocation", async t => {
  const dir = mkdtempSync(path.join(tmpdir(), "pdc-sales-access-"));
  const password = "Synthetic-password-274";
  const server = spawn(process.execPath, ["server.js"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: { HOST: "127.0.0.1", PORT: "0", DATA_DIR: dir, ADMIN_EMAIL: "admin@example.com", ADMIN_PASSWORD: password },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => {
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  });
  const port = await new Promise((resolve, reject) => {
    server.stdout.on("data", chunk => {
      const match = String(chunk).match(/port (\d+)/);
      if (match) resolve(match[1]);
    });
    server.once("exit", code => reject(new Error("Test server exited " + code)));
  });
  const cookies = {};
  const request = async (name, url, body, status = 200, token) => {
    const response = await fetch("http://127.0.0.1:" + port + "/api/" + url, {
      method: body ? url.startsWith("users/") ? "PATCH" : "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        "X-CallFlow-Connector": "pdc-dashboard",
        ...(token ? { Authorization: "Bearer " + token } : { Cookie: cookies[name] || "" }),
      },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, status, [name, url, response.status, data.error].join(" "));
    if (url === "auth/login") cookies[name] = response.headers.get("set-cookie").split(";")[0];
    return data;
  };
  const login = name => request(name, "auth/login", { email: name + "@example.com", password });
  const create = async (name, role, pages) => {
    const person = await request("admin", "users", { name, email: name+"@example.com", password, role, pages }, 201);
    await login(name);
    return person.id;
  };
  await login("admin");
  const seller = await create("seller", "salesperson", ["crm"]);
  const operator = await create("operator", "salesperson", ["operations"]);
  const leader = await create("leader", "teamleader", ["operations"]);
  await request("admin", "operations/profile", { id: operator, leaderId: leader, serviceIds: [], capacity: 0 });
  const lead = (assignedTo, name, phone) => request("admin", "leads", {
    name, phone, assignedTo, notes: "Private CRM notes",
  }, 201);
  const outside = await lead(seller, "Outside the team", "9990001501");
  const inside = await lead(operator, "Assigned to operations", "9990001502");
  await request("seller", "operations", undefined, 403);
  await request("seller", "operations/renewal", {}, 403);
  await request("seller", "calendar", undefined, 403);
  await request("seller", "calendar/connect", {}, 403);
  await request("seller", "reports", undefined, 403);
  for (const name of ["operator", "leader"]) {
    const state = await request(name, "state");
    assert.deepEqual(state.leads, []);
    assert.deepEqual(state.calls, []);
    await request(name, "leads", {}, 403);
    const details = await request(name, "operations");
    assert.deepEqual(details.leads.map(l => l.id), [inside.id]);
    assert.doesNotMatch(JSON.stringify(details), /Private CRM notes|999000150[12]|Outside the team/);
    await request(name, "calendar");
    await request(name, "operations/call-insight", {}, 403);
    await request(name, "operations/message", {}, 403);
  }
  await request("leader", "operations/assign", {leadId:outside.id, salespersonId:operator}, 403);
  const mobile = (name, code) => request(name, "callflow/auth/login", {
    identity: name+"@example.com", password,
  }, code);
  await mobile("operator", 401);
  const { accessToken, refreshToken } = await mobile("seller", 200);
  const changes = await request("seller", "callflow/sync/changes", undefined, 200, accessToken);
  assert.deepEqual(changes.leads.map(l=>l.id), [outside.id]);
  await request("seller", "callflow/performance/today", undefined, 403, accessToken);
  await request("admin", "users/"+seller, { pages:["sales-reports"] });
  await request("seller", "state", undefined, 401);
  await login("seller");
  await request("seller", "reports");
  await request("seller", "operations", undefined, 403);
  assert.deepEqual((await request("seller", "state")).leads, []);
  await mobile("seller", 401);
  await request("admin", "users/"+seller, { pages:["crm", "sales-reports"] });
  await request("seller", "callflow/sync/changes", undefined, 401, accessToken);
  await request("seller", "callflow/auth/refresh", { refreshToken }, 401);
  const newSession = await mobile("seller", 200);
  await request("seller", "callflow/performance/today", undefined, 200, newSession.accessToken);
});

test("a pending calendar authorization cannot complete after Operations access is removed", async () => {
  const user = { id:"seller", role:"salesperson", pages:'["operations"]' };
  let pending;
  const calendar = createCalendar({
    db: { prepare: () => ({ get: () => user, run: () => {} }) },
    rows: () => [], record: () => pending, put: (kind, value) => { pending = value; },
    body: async () => ({}),
    fail: (message, status) => { throw Object.assign(new Error(message), { status }); },
  }, {
    env: { GOOGLE_CLIENT_ID:"example", GOOGLE_CLIENT_SECRET:"example",
      GOOGLE_REDIRECT_URI:"https://example.com/api/calendar/callback",
      GOOGLE_CALENDAR_ENCRYPTION_KEY:Buffer.alloc(32).toString("base64") },
    request: () => assert.fail("Google should not be contacted"),
  });
  let auth, cookie;
  await calendar.route({method:"POST"}, new URL("https://example.com/api/calendar/connect"), user,
    result => { auth = new URL(result.authorizationUrl); },
    {setHeader: (name, value) => { cookie = value.split(";")[0]; }});
  const callback = new URL("https://example.com/api/calendar/callback?code=demo");
  callback.searchParams.set("state", auth.searchParams.get("state"));
  user.pages = '["crm"]';
  await assert.rejects(calendar.callback({headers:{cookie}},callback,{}), {status:403});
});
