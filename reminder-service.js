// Opt-in Web Push. Private photos, names, health details, links and staff cookies never
// go into a notification. Only the participant's own, verified session can subscribe.
import push from "web-push";
import { createHash } from "node:crypto";
import { can } from "./access-policy.js";
const hash = text => createHash("sha256").update(text).digest("hex");
const providers = new Set(["fcm.googleapis.com", "updates.push.services.mozilla.com",
  "push.services.mozilla.com", "web.push.apple.com", "wns.windows.com"]);
function validSubscription(sub) {
  if (typeof sub?.endpoint !== "string" || sub.endpoint.length > 2048) return false;
  try {
    const url = new URL(sub.endpoint);
    return url.protocol === "https:" && !url.port && !url.username && !url.password &&
      (providers.has(url.hostname) || url.hostname.endsWith(".notify.windows.com") ||
       url.hostname.endsWith(".push.apple.com") || url.hostname.endsWith(".push.services.mozilla.com")) &&
      /^[A-Za-z0-9_-]{87}$/.test(sub.keys?.p256dh) && /^[A-Za-z0-9_-]{22}$/.test(sub.keys?.auth);
  } catch { return false; }
}

export function createReminders({ db, fail, body, audit, send = push.sendNotification.bind(push) }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS push_identity(id INTEGER PRIMARY KEY, keys TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS push_devices(
      device TEXT PRIMARY KEY, owner TEXT NOT NULL, portal TEXT, subscription TEXT NOT NULL,
      sent TEXT NOT NULL DEFAULT '[]', last_try INTEGER DEFAULT 0, failed INTEGER DEFAULT 0);
  `);
  let keys = db.prepare("SELECT keys FROM push_identity WHERE id=1").get()?.keys;
  if (!keys) {
    keys = JSON.stringify(push.generateVAPIDKeys());
    db.prepare("INSERT INTO push_identity VALUES(1,?)").run(keys);
  }
  const vapidDetails = { ...JSON.parse(keys), subject: process.env.VAPID_SUBJECT || "https://localhost" };
  let monitor;
  const discard = db.prepare("DELETE FROM push_devices WHERE device=?");
  const lookup = db.prepare("SELECT * FROM push_devices WHERE device=?");
  const staff = db.prepare("SELECT * FROM users WHERE active=1 AND id=?");
  const start = service => { monitor = service; };
  async function route(req, url, user, json) {
    const portal = req.headers.authorization !== undefined;
    const owner = portal ? "client:" + monitor.portalClientId(req) : user?.id;
    const token = portal ? hash(req.headers.authorization.slice(7)) : null;
    if (!owner || (!portal && !can(user,"monitor-pending")))
      fail("Monitoring login required.", 403);
    if (url.pathname !== "/api/reminders/device" || req.method !== "POST")
      fail("Unknown reminder action.", 404);
    const { action, subscription } = await body(req);
    if (!portal) {
      const current = staff.get(owner);
      if (current?.role!==user.role) fail("Please log in.",401);
      if (!can(current,"monitor-pending")) fail("Pending and reminders access required.",403);
    }
    if (portal && !monitor.activePortal(owner.slice(7),token)) fail("Check-in link expired.",401);
    if (action !== "status" && !validSubscription(subscription)) fail("Unsupported notification subscription.");
    const device = hash(String(subscription?.endpoint || ""));
    const existing = lookup.get(device);
    const own = existing && existing.owner === owner && existing.portal === token;
    if (action === "status")
      return json({ enabled: !!own, publicKey: vapidDetails.publicKey, failed: !!(own && existing.failed) });
    if (action === "off") {
      if (own) discard.run(device);
    } else if (action === "on") {
      if (!own && db.prepare("SELECT COUNT(*) AS n FROM push_devices WHERE owner=?").get(owner).n >= 8)
        fail("Reminder device limit reached.");
      const sub = { endpoint: subscription.endpoint,
        keys: { auth: subscription.keys.auth, p256dh: subscription.keys.p256dh } };
      db.prepare("INSERT OR REPLACE INTO push_devices(device,owner,portal,subscription) VALUES(?,?,?,?)")
        .run(device, owner, token, JSON.stringify(sub));
    } else fail("Choose a reminder preference.");
    audit({id:owner}, "monitor_reminders_" + action, device);
    json({ enabled: action === "on" });
  }
  const inFlight = new Set();
  async function deliver(row, alerts) {
    const {device, owner, portal} = row;
    if (inFlight.has(device) || Date.now() - row.last_try < 300000) return;
    const id = portal ? owner.slice(7) : owner;
    const user = portal ? null : staff.get(id);
    if (portal ? !monitor.activePortal(id,portal) : !can(user,"monitor-pending")) return discard.run(device);
    const due = alerts.filter(a => portal
      ? a.clientId === id && !["feedback","inactive"].includes(a.type)
      : a.ownerId === id || (["admin","manager"].includes(user.role) && (a.level === "admin" || !a.ownerId)));
    const prior = new Set(JSON.parse(row.sent));
    if (!due.some(a => !prior.has(a.id))) return;
    inFlight.add(device);
    try {
      const message = portal ? "A check-in is due. Open your private link to update it."
        : "Pending coaching tasks are ready for review. Open Client Monitoring.";
      await send(JSON.parse(row.subscription), JSON.stringify({message, staff: !portal}),
        {vapidDetails, TTL: 1800, timeout: 10000});
      db.prepare("UPDATE push_devices SET sent=?,last_try=?,failed=0 WHERE device=? AND owner=?")
        .run(JSON.stringify(due.map(a => a.id)), Date.now(),device,owner);
    } catch (error) {
      if ([404,410].includes(error.statusCode)) discard.run(device);
      else db.prepare("UPDATE push_devices SET failed=1,last_try=? WHERE device=?").run(Date.now(),device);
    } finally { inFlight.delete(device); }
  }
  function schedule(alerts) {
    if (!monitor) return;
    return Promise.all(db.prepare("SELECT * FROM push_devices").all().map(row=>
      deliver(row,alerts).catch(() => console.warn("Unable to process a reminder subscription."))));
  }
  return {start,route,schedule};
}
