import {
  randomBytes,
  randomUUID,
  createHash,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
import { can } from "./access-policy.js";
const hash = (v) => createHash("sha256").update(v).digest("hex");
const scopes = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events",
];
const callbackPath = "/api/calendar/callback";
const loopback = (url) =>
  url?.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
const writable = (calendar) => ["owner", "writer"].includes(calendar.accessRole);
export function createCalendar(
  { db, rows, record, put, body, fail, audit, leadAccess },
  { env = process.env, request = fetch } = {},
) {
  const key = Buffer.from(env.GOOGLE_CALENDAR_ENCRYPTION_KEY || "", "base64");
  const redirect = URL.parse(env.GOOGLE_REDIRECT_URI || "");
  const ready = () =>
    !!(
      env.GOOGLE_CLIENT_ID &&
      env.GOOGLE_CLIENT_SECRET &&
      redirect?.pathname === callbackPath &&
      (redirect.protocol === "https:" || loopback(redirect)) &&
      key.length === 32
    );
  // HTTP is supported only for local development on the configured loopback host.
  const oauthCookie = (req, value, seconds) => {
    const local = loopback(redirect) && req.headers?.host === redirect.host;
    return `pdc_calendar_oauth=${value}; Path=${callbackPath}; HttpOnly; SameSite=Lax; Max-Age=${seconds}${local ? "" : "; Secure"}`;
  };
  const locks = new Set();
  const calendarOwner = (id) =>
    db.prepare("SELECT * FROM users WHERE id=? AND active=1").get(id);
  const remove = (kind, id) =>
    db.prepare("DELETE FROM records WHERE kind=? AND id=?").run(kind, id);
  function seal(value) {
    const iv = randomBytes(12),
      c = createCipheriv("aes-256-gcm", key, iv);
    return Buffer.concat([
      iv,
      c.update(JSON.stringify(value)),
      c.final(),
      c.getAuthTag(),
    ]).toString("base64");
  }
  function unseal(value) {
    const b = Buffer.from(value, "base64"),
      c = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
    c.setAuthTag(b.subarray(-16));
    return JSON.parse(
      Buffer.concat([c.update(b.subarray(12, -16)), c.final()]).toString(),
    );
  }
  async function token(params) {
    const r = await request("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        ...params,
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok)
      throw new Error(
        "Google authorization expired or failed. Reconnect your calendar.",
      );
    return r.json();
  }
  async function google(c, path, options = {}) {
    if (!ready()) fail("Google Calendar server setup is required.", 503);
    let t = unseal(c.secret);
    if (!t.expires || t.expires < Date.now() + 60000) {
      const next = await token({
        grant_type: "refresh_token",
        refresh_token: t.refresh_token,
      });
      t = { ...t, ...next, expires: Date.now() + next.expires_in * 1000 };
      // A token request must not restore a disconnected calendar or replace a
      // newer selection or authorization made while Google was responding.
      const latest = own({id: c.ownerId}, c.id);
      if (latest.calendarId !== c.calendarId) fail("Calendar selection changed. Retry.", 409);
      if (latest.secret === c.secret) {
        c.secret = seal(t);
        put("calendarConnections", { ...latest, secret: c.secret });
      } else {
        c.secret = latest.secret;
        t = unseal(c.secret);
      }
    }
    return request("https://www.googleapis.com/calendar/v3/" + path, {
      ...options,
      headers: {
        Authorization: "Bearer " + t.access_token,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(15000),
    });
  }
  const own = (u, id) => {
    if (typeof id !== "string" || !id) fail("Calendar connection required.", 400);
    const c = record("calendarConnections", id);
    if (!c || c.ownerId !== u.id) fail("Calendar connection not found.", 404);
    return c;
  };
  const safe = (c) => ({
    id: c.id,
    label: c.label,
    calendarId: c.calendarId,
    calendarName: c.calendarName,
  });
  async function publish(c, id, event) {
    const path = "calendars/" + encodeURIComponent(c.calendarId) + "/events";
    const target = path + "/" + encodeURIComponent(id);
    if (!event) {
      const r = await google(c, target, { method: "DELETE" });
      if (!r.ok && ![404, 410].includes(r.status)) fail("Google Calendar cancellation failed.", 502);
      return { googleUrl: "" };
    }
    // Stable Google-compatible ID makes retries safe after uncertain network outcomes.
    const update = () => google(c, target, { method: "PUT", body: JSON.stringify(event) });
    let r = await update();
    if (r.status === 404) {
      r = await google(c, path, {
        method: "POST",
        body: JSON.stringify({ ...event, id }),
      });
      if (r.status === 409) r = await update();
    }
    if (!r.ok) fail("Google Calendar sync failed. Check calendar access and retry.", 502);
    return { googleUrl: (await r.json()).htmlLink || "" };
  }
  const eventTimes = (start, end) => ({
    start: { dateTime: start, timeZone: "Asia/Kolkata" },
    end: { dateTime: end, timeZone: "Asia/Kolkata" },
  });
  // This is an internal adapter. The Meetings API validates client access and
  // owns local records. Never copy coaching notes, contacts or attendees here.
  async function syncClientMeeting(u, {eventId, connectionId, title, start, end, cancelled}) {
    if (!can(u, "meetings") || !can(calendarOwner(u.id), "meetings"))
      fail("Meetings access required.", 403);
    const c = own(u, connectionId);
    if (!c.calendarId) fail("Choose a Google calendar first.", 400);
    if (typeof eventId !== "string" || !/^[a-v0-9]{5,1024}$/.test(eventId))
      fail("Invalid meeting event ID.", 400);
    if (cancelled) return publish(c, eventId, null);
    if (typeof title !== "string" || !title.trim() || !(Date.parse(start) < Date.parse(end)))
      fail("Check the meeting title and times.", 400);
    return publish(c, eventId, {
      summary: title,
      visibility: "private",
      ...eventTimes(start, end),
    });
  }
  async function sync(m, u) {
    const c = own(u, m.connectionId);
    if (!c.calendarId || c.calendarId !== m.calendarId)
      fail("Reconnect the original calendar before retrying.", 409);
    try {
      const { googleUrl } = await publish(c, m.eventId, m.cancelled ? null : {
        summary: m.title,
        description: m.notes,
        location: m.location,
        ...eventTimes(m.start, m.end),
      });
      m.googleUrl = googleUrl;
      m.syncStatus = "synced";
      m.syncError = "";
    } catch {
      m.syncStatus = "failed";
      m.syncError =
        "Saved here, but Google sync failed. Check your connection and retry.";
    }
    m.updatedAt = new Date().toISOString();
    put("meetings", m);
    return m;
  }
  async function callback(req, url, res) {
    if (url.pathname !== callbackPath) return false;
    const state = url.searchParams.get("state") || "";
    const s = record("calendarOAuth", hash(state));
    const browser = (req.headers.cookie || "")
      .split(";")
      .map((x) => x.trim())
      .find((x) => x.startsWith("pdc_calendar_oauth="))
      ?.split("=")[1];
    if (!s || s.expires < Date.now() || !browser || s.browser !== hash(browser))
      fail("Calendar connection expired. Start again from the dashboard.", 400);
    remove("calendarOAuth", s.id);
    // OAuth returns outside the staff session. Check the owner's current grant.
    const u = calendarOwner(s.ownerId);
    const page = s.page === "meetings" ? "meetings" : "operations";
    if (!can(u, page)) fail("Account is unavailable.", 403);
    let result = "connected";
    try {
      if (url.searchParams.has("error") || !url.searchParams.get("code"))
        throw new Error();
      const t = await token({
        grant_type: "authorization_code",
        code: url.searchParams.get("code"),
        redirect_uri: env.GOOGLE_REDIRECT_URI,
        code_verifier: s.verifier,
      });
      if (
        !t.refresh_token ||
        !scopes.every((x) => (t.scope || "").split(" ").includes(x))
      )
        throw new Error();
      const old = s.connectionId ? own(u, s.connectionId) : null;
      const c = {
        id: old?.id || randomUUID(),
        ownerId: u.id,
        label: s.label,
        calendarId: old?.calendarId || "",
        calendarName: old?.calendarName || "",
        secret: seal({ ...t, expires: Date.now() + t.expires_in * 1000 }),
      };
      if (c.calendarId) {
        const r = await google(
          c,
          "users/me/calendarList/" + encodeURIComponent(c.calendarId),
        );
        if (!r.ok || !writable(await r.json()))
          throw new Error();
      }
      if (!can(calendarOwner(s.ownerId), page)) throw new Error();
      if (old && own(u, old.id).calendarId !== old.calendarId) throw new Error();
      put("calendarConnections", c);
      audit(u, "google_calendar_connected", u.id);
    } catch {
      result = "failed";
    }
    res.writeHead(303, {
      Location: "/?calendar=" + result + "#view-" + page,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Set-Cookie": oauthCookie(req, "", 0),
    });
    res.end();
    return true;
  }
  const hasLinkedEvents = (kind, id) => rows(kind).some(
    (m) => m.connectionId === id && (!m.cancelled || m.syncStatus !== "synced"),
  );
  function checkSelection(c, calendarId) {
    if (c.calendarId !== calendarId &&
        (hasLinkedEvents("meetings", c.id) || hasLinkedEvents("clientCalendar", c.id)))
      fail("This connection has meetings. Add another connection to use a different calendar.", 409);
  }
  async function route(req, url, u, json, res) {
    const base = ["/api/calendar", "/api/meetings/google"].find(
      path => url.pathname === path || url.pathname.startsWith(path + "/"),
    );
    if (!base) return false;
    const clientPage = base === "/api/meetings/google";
    const page = clientPage ? "meetings" : "operations";
    if (!can(u, page)) fail(clientPage ? "Meetings access required." : "Sales operations access required.", 403);
    const action = url.pathname.slice(base.length);
    if (req.method === "GET" && action === "") {
      const data = {
        configured: ready(),
        connections: rows("calendarConnections")
          .filter((c) => c.ownerId === u.id)
          .map(safe),
      };
      if (!clientPage) data.meetings = rows("meetings").filter(
        (m) => u.role === "admin" || m.ownerId === u.id,
      );
      json(data);
      return true;
    }
    if (req.method !== "POST") fail("Method not allowed.", 405);
    const b = await body(req);
    if (action === "/connect") {
      if (!ready())
        fail(
          "Google Calendar server setup is required. See the setup guide.",
          503,
        );
      const existing = b.connectionId ? own(u, b.connectionId) : null;
      const state = randomBytes(32).toString("hex"),
        browser = randomBytes(32).toString("hex"),
        verifier = randomBytes(32).toString("base64url");
      for (const s of rows("calendarOAuth"))
        if (s.expires < Date.now()) remove("calendarOAuth", s.id);
      put("calendarOAuth", {
        id: hash(state),
        ownerId: u.id,
        page,
        connectionId: existing?.id,
        browser: hash(browser),
        verifier,
        label: String(b.label || existing?.label || "Google Calendar").slice(
          0,
          100,
        ),
        expires: Date.now() + 600000,
      });
      res.setHeader("Set-Cookie", oauthCookie(req, browser, 600));
      const q = new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID,
        redirect_uri: env.GOOGLE_REDIRECT_URI,
        response_type: "code",
        scope: scopes.join(" "),
        access_type: "offline",
        prompt: "select_account consent",
        state,
        code_challenge: createHash("sha256")
          .update(verifier)
          .digest("base64url"),
        code_challenge_method: "S256",
      });
      json({
        authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?" + q,
      });
      return true;
    }
    if (action === "/calendars") {
      const c = own(u, b.connectionId),
        calendars = [];
      let pageToken = "";
      do {
        const r = await google(
          c,
          "users/me/calendarList?minAccessRole=writer&maxResults=250" +
            (pageToken ? "&pageToken=" + encodeURIComponent(pageToken) : ""),
        );
        if (!r.ok)
          fail("Unable to load calendars. Reconnect your Google account.", 502);
        const p = await r.json();
        calendars.push(
          ...(p.items || []).filter(writable).map((x) => ({ id: x.id, name: x.summary })),
        );
        pageToken = p.nextPageToken;
      } while (pageToken);
      json({ calendars });
      return true;
    }
    if (action === "/select") {
      const c = own(u, b.connectionId);
      checkSelection(c, b.calendarId);
      const r = await google(
        c,
        "users/me/calendarList/" + encodeURIComponent(String(b.calendarId)),
      );
      if (!r.ok) fail("Calendar unavailable.", 400);
      const cal = await r.json();
      if (!writable(cal))
        fail("Choose a calendar you can edit.", 403);
      const latest = own(u, b.connectionId);
      checkSelection(latest, cal.id);
      latest.calendarId = cal.id;
      latest.calendarName = cal.summary;
      put("calendarConnections", latest);
      json(safe(latest));
      return true;
    }
    if (action === "/disconnect") {
      const c = own(u, b.connectionId);
      if (hasLinkedEvents("clientCalendar", c.id))
        fail("This calendar has linked client meetings. Remove their Google events or retry pending changes first.", 409);
      if (
        rows("meetings").some(
          (m) => m.connectionId === c.id && m.syncStatus !== "synced",
        )
      )
        fail("Retry pending meeting changes before disconnecting.", 409);
      remove("calendarConnections", c.id);
      audit(u, "google_calendar_disconnected", c.id);
      json({ ok: true });
      return true;
    }
    if (!clientPage && ["/meeting", "/retry", "/cancel"].includes(action)) {
      const previous = b.id ? record("meetings", b.id) : null;
      if (b.id && (!previous || previous.ownerId !== u.id))
        fail("Meeting not found.", 404);
      if (action !== "/meeting" && !previous) fail("Meeting required.", 400);
      const id = previous?.id || randomUUID();
      if (locks.has(id))
        fail("This meeting is syncing. Try again shortly.", 409);
      locks.add(id);
      try {
        let m = previous;
        if (action === "/meeting") {
          if (previous?.cancelled)
            fail("Cancelled meetings cannot be edited.", 409);
          const c = own(u, previous?.connectionId || b.connectionId);
          if (!c.calendarId) fail("Choose a Google calendar first.", 400);
          const start = new Date(b.start),
            end = new Date(b.end),
            title = String(b.title || "").trim();
          if (
            !title ||
            title.length > 200 ||
            !Number.isFinite(start.getTime()) ||
            !Number.isFinite(end.getTime()) ||
            end <= start ||
            end - start > 7 * 86400000
          )
            fail(
              "Enter a title and valid start/end times (maximum 7 days).",
              400,
            );
          if (b.leadId) leadAccess(u, b.leadId);
          m = {
            ...previous,
            id,
            ownerId: u.id,
            connectionId: c.id,
            calendarId: c.calendarId,
            eventId: previous?.eventId || "pdc" + id.replaceAll("-", ""),
            title,
            start: start.toISOString(),
            end: end.toISOString(),
            notes: String(b.notes || "").slice(0, 3000),
            location: String(b.location || "").slice(0, 300),
            leadId: b.leadId || "",
            cancelled: false,
          };
        }
        if (action === "/cancel") m = { ...m, cancelled: true };
        own(u, m.connectionId);
        m.syncStatus = "pending";
        put("meetings", m);
        const result = await sync(m, u);
        audit(u, "calendar_meeting_" + action.slice(1), id);
        json(result);
      } finally {
        locks.delete(id);
      }
      return true;
    }
    fail("Endpoint not found.", 404);
  }
  return { route, callback, syncClientMeeting };
}
