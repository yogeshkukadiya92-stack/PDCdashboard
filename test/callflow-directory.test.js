import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const token = "directory-test-token".repeat(2);
async function start(t, secret) {
  const dir = mkdtempSync(path.join(tmpdir(), "pdc-directory-"));
  const child = spawn(process.execPath, ["server.js"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: {
      PORT: "0", DATA_DIR: dir, ADMIN_EMAIL: "admin@example.com",
      ADMIN_PASSWORD: "test-pass", CALLFLOW_DIRECTORY_TOKEN: secret,
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(async () => {
    if (child.exitCode === null) {
      const closed = once(child, "exit");
      child.kill();
      await closed;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const port = await new Promise((resolve, reject) => {
    child.stdout.once("data", data => resolve(String(data).match(/port (\d+)/)[1]));
    child.once("exit", () => reject(new Error("PDC startup failed")));
  });
  const base = `http://127.0.0.1:${port}/api/callflow/`;
  async function directory(auth, method = "GET") {
    const response = await fetch(base + "user-directory", {
      method, headers: auth ? { Authorization: auth } : {},
    });
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    return { status: response.status, body: await response.json() };
  }
  return { base, directory, database: path.join(dir, "pdc.sqlite") };
}

test("directory fails closed for missing or short server secrets", async t => {
  for (const secret of [undefined, "   " + "a".repeat(31) + "   "]) {
    const { directory } = await start(t, secret);
    assert.equal((await directory("Bearer " + (secret?.trim() || token))).status, 401);
  }
});

test("directory accepts only the server token and tracks actual PDC app use", async t => {
  const { base, directory, database } = await start(t, " " + token + " ");
  const auth = "Bearer " + token;
  for (const header of [null, "Basic " + token, "Bearer " + "x".repeat(token.length)])
    assert.equal((await directory(header)).status, 401);
  assert.equal((await directory(auth, "POST")).status, 405);
  assert.deepEqual(await directory(auth), { status: 200, body: { users: [] } });

  const connector = { "X-CallFlow-Connector": "pdc-dashboard" };
  for (const installId of ["phone-one", "phone-two"]) {
    const login = await fetch(base + "auth/login", {
      method: "POST", headers: { ...connector, "Content-Type": "application/json" },
      body: JSON.stringify({ identity: "admin@example.com", password: "test-pass", installId }),
    });
    const { accessToken, accountId } = await login.json();
    assert.equal(login.status, 200);
    assert.equal((await directory("Bearer " + accessToken)).status, 401);
    const logout = await fetch(base + "auth/logout", {
      method: "POST", headers: { ...connector, Authorization: "Bearer " + accessToken },
    });
    assert.equal(logout.status, 200);
    assert.deepEqual((await directory(auth)).body.users, [{
      id: accountId, name: "PDC Admin", email: "admin@example.com",
      mobile: null, active: true, lastSeenAt: null,
    }]);
  }

  const db = new DatabaseSync(database);
  try {
    db.exec(`
      INSERT INTO users (id,name,email,role,password,active) VALUES
        ('a','Offline','a@example.com','salesperson','secret',0),
        ('b','Web only','b@example.com','salesperson','secret',1),
        ('c','Receipt only','c@example.com','salesperson','secret',1);
      INSERT INTO records VALUES
        ('callflow_devices','older','{"userId":"a","lastSyncAt":"2026-02-02T06:00:00Z"}'),
        ('callflow_devices','recent','{"userId":"a","changedAt":"2026-02-03T06:00:00Z"}');
      INSERT INTO audit VALUES
        ('s','a','callflow_synced','event','2026-02-04T03:00:00.000Z'),
        ('w','b','call_logged','event','2026-02-05T03:00:00.000Z');
      INSERT INTO callflow_receipts VALUES ('c','event','digest');
    `);
    const { users } = (await directory(auth)).body;
    assert.equal(users.length, 3);
    assert.equal(users.some(u => u.id === "b"), false);
    assert.deepEqual(users.find(u => u.id === "a"), {
      id: "a", name: "Offline", email: "a@example.com", mobile: null,
      active: false, lastSeenAt: "2026-02-04T03:00:00.000Z",
    });
    assert.equal(users.find(u => u.id === "c").lastSeenAt, null);
    db.exec("DELETE FROM audit WHERE id='s'");
    assert.equal((await directory(auth)).body.users.find(u => u.id === "a").lastSeenAt,
      "2026-02-03T06:00:00.000Z");
  } finally {
    db.close();
  }
});
