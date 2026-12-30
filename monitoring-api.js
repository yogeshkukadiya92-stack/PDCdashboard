import { createHash, randomBytes, randomUUID } from "node:crypto";
import { istDay, validDate } from "./crm-domain.js";
import { can } from "./access-policy.js";
import { weightSummary } from "./monitor-metrics.js";
import { meetingSummary } from "./meeting-plan.js";
import { applyServiceStatus, holdAt, holdState, lastResume, planEndDate, serviceProgress, serviceState } from "./service-period.js";

const DAY = 86_400_000;
const shift = (date, n) => new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10);
const dayOfWeek = (date) => new Date(date).getUTCDay();
const monday = (date) => shift(date, -((dayOfWeek(date) + 6) % 7));
const hash = (value) => createHash("sha256").update(value).digest("hex");
function bearerHash(req) {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || "")?.[1];
  return token && hash(token);
}
const istTime = (now) => new Date(now.getTime() + 330 * 60_000).toISOString().slice(11, 16);

// Photos stay in the private database. Never trust a filename or client MIME type.
function decodePhoto(value, fail) {
  const match = typeof value === "string" && value.match(
    /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/,
  );
  if (!match || match[2].length > 1_800_000)
    fail("Choose a JPEG, PNG or WebP photo up to 1.35 MB.");
  const bytes = Buffer.from(match[2], "base64");
  const type = match[1];
  const correctType = {
    jpeg: bytes.subarray(0, 3).toString("hex") === "ffd8ff" &&
      bytes.subarray(-2).toString("hex") === "ffd9",
    png: bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" &&
      bytes.toString("ascii", 12, 16) === "IHDR",
    webp: bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP",
  };
  if (bytes.length < 20 || !correctType[type] || bytes.toString("base64") !== match[2])
    fail("Invalid photo data. Try another image.");
  return { bytes, mime: "image/" + type };
}

const slots = ["morning", "afternoon", "evening"];
const defaults = {
  morning: "10:30", afternoon: "15:00", evening: "21:00", feedback: "21:30",
  feedbackMode: "daily", weightDay: 1, formDay: 7, leaderAfter: 2, adminAfter: 3,
};
const fields = {
  diet: [0, 100], energy: [1, 5, true], sleep: [1, 5, true],
  water: [0, 20], exercise: [0, 1440, true], support: [1, 5, true],
  satisfaction: [1, 5, true],
};
const manage = (u) => u.role === "admin" || u.role === "manager";
const entrySource = entry => entry?.source ?? (entry?.by === "Client" ? "client" : entry?.by ? "manual" : null);
const staffRoles = ["admin", "manager", "coach", "nutritionist", "teamleader"];
const monitorSections = ["pending","food","feedback","weekly","progress","team","reports","settings","ai"];
const actionPages = {
  meal:"food", feedback:"feedback", weekly:"weekly", followup:"pending", settings:"settings",
  "issue-form-link":"weekly", "revoke-form-link":"weekly",
};
const monitorStaff = u => staffRoles.includes(u?.role) && can(u, "monitor");
function monitorAccess(u) {
  const access = Object.fromEntries(monitorSections.map(key => [key,can(u,"monitor-"+key)]));
  // A full client link itself grants access to all of these sections.
  access.fullLink = manage(u) && ["pending","food","feedback","weekly","progress"].every(key=>access[key]);
  return access;
}

// Live needs completion counters, weights and stars even when detailed pages
// are disabled. Keep notes, identifiable photos and history out of that payload.
function restrictDetails(client, access, date, weekStart) {
  const aggregate = access.team || access.reports;
  for (const day of client.days) {
    const showDetails = day.date === date || access.progress;
    if (!access.food || !showDetails) {
      for (const [slot,meal] of Object.entries(day.meals)) {
        day.meals[slot] = { hasPhoto:!!meal.photoId, ...(aggregate ? {at:meal.at} : {}) };
      }
    }
    if (!access.feedback || !showDetails) {
      day.feedback = day.feedback.map(({slot,at}) => ({slot,...(aggregate ? {at} : {})}));
    }
  }
  if (!access.progress) {
    client.weightSummary = weightSummary(client,date);
    const from = access.reports ? shift(weekStart,-7) : weekStart;
    client.weeks = client.weeks.filter(w => w.weekStart >= from);
  }
  if (!access.weekly || !access.progress) {
    client.weeks = client.weeks.map(w => {
      if (access.weekly && w.weekStart === weekStart) return w;
      const { weekStart:start,date,weight,weightDate,formDate,completed,satisfaction,support } = w;
      return {weekStart:start,date,weight,weightDate,formDate,completed,satisfaction,...(access.team ? {support} : {})};
    });
  }
  if (!access.pending) {
    client.alerts = client.alerts.map(({type,level,ownerId}) => ({type,level,ownerId}));
  }
}
const assignments = {
  coachId: ["coach", "nutritionist", "admin", "manager"],
  leaderId: ["teamleader"],
  nutritionistId: ["nutritionist"],
};
function activePlan(client, profile, date) {
  return !profile.paused && serviceState(client, date) === "active";
}
const emptyDay = (date) => ({ date, meals: {}, feedback: [] });
const emptyProfile = {
  goal: "", startWeight: null, targetWeight: null, coachId: "", leaderId: "",
  nutritionistId: "", paused: false, consent: false, linkExpiresAt: null,
};
const timestamp = (date, time) => new Date(date + "T" + time + ":00+05:30").toISOString();
const digestDay = (date) => Math.floor(Date.parse(date) / DAY);
const checkinDate = (date) => validDate(date) && date >= "0001-01-01";

function reviewDue(day, mode) {
  if (mode === "daily") return day.feedback.length ? "" : "Daily coach feedback due";
  const waiting = slots.filter(s => day.meals[s] && !day.feedback.some(f => f.slot === s));
  return waiting.length ? "Coach feedback due for " + waiting.join(", ") : "";
}

// A server tick and an on-demand snapshot both apply this same deadline policy.
function dueAlerts(client, profile, settings, day, week, users, clock, lastActivity) {
  const date = day.date;
  if (!activePlan(client, profile, date)) return { alerts: [], inactiveDays: 0 };
  const first = checkinDate(client.startDate) ? client.startDate :
    Number.isFinite(Date.parse(client.createdAt)) ? istDay(client.createdAt) : date;
  const resumed = lastResume(client,date);
  const start = resumed > first ? resumed : first;
  const last = lastActivity >= start ? lastActivity : shift(start, -1);
  const inactiveDays = Math.max(0, digestDay(date) -
    digestDay(last) - (clock < settings.evening ? 1 : 0));
  const alerts = [];
  const add = (type, label, deadline, atDate = date, level = "coach") => {
    if (atDate < start || atDate > date || (atDate === date && deadline > clock)) return;
    const assigned = (key) => {
      const user = users.get(profile[key]);
      return assignments[key].includes(user?.role) ? user.id : "";
    };
    const ownerId = level === "admin" ? "" : level === "leader" ? assigned("leaderId") :
      assigned("coachId") || assigned("nutritionistId");
    const owner = users.get(ownerId)?.name ||
      (level === "admin" ? "Admin" : level === "leader" ? "Team leader" :
        "Unassigned");
    alerts.push({
      id: [client.id, atDate, type].join(":"), clientId: client.id,
      type, label, level, owner, ownerId, dueAt: timestamp(atDate, deadline),
    });
  };
  for (const slot of slots) {
    if (!day.meals[slot]) add(slot, slot[0].toUpperCase() + slot.slice(1) + " food missing", settings[slot]);
  }
  const review = reviewDue(day, settings.feedbackMode);
  if (review) add("feedback", review, settings.feedback);
  const weekStart = monday(date);
  if (!week?.weight)
    add("weight", "Weekly weight due", settings.feedback, shift(weekStart, settings.weightDay - 1));
  if (!week?.completed)
    add("form", "Weekly feedback due", settings.feedback, shift(weekStart, settings.formDay - 1));
  if (inactiveDays >= settings.leaderAfter) {
    const level = inactiveDays >= settings.adminAfter ? "admin" : "leader";
    const lastDeadline = clock < settings.evening ? shift(date, -1) : date;
    add("inactive", inactiveDays + " days without a check-in", settings.evening, lastDeadline, level);
  }
  return { alerts, inactiveDays };
}

export function createMonitoring({ db, rows, record, put, transaction, audit, fail, body, onAlerts }) {
  // Separate tables avoid exposing health records, tokens or images in the CRM export.
  db.exec(`
    CREATE TABLE IF NOT EXISTS monitor_profiles(
      client TEXT PRIMARY KEY, data TEXT NOT NULL, link_hash TEXT UNIQUE, expires TEXT
    );
    CREATE TABLE IF NOT EXISTS monitor_form_links(
      client TEXT PRIMARY KEY, link_hash TEXT NOT NULL UNIQUE, expires TEXT NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS monitor_remove_form_link AFTER DELETE ON monitor_profiles
    BEGIN
      DELETE FROM monitor_form_links WHERE client=OLD.client;
    END;
    CREATE TABLE IF NOT EXISTS monitor_days(
      client TEXT NOT NULL, date TEXT NOT NULL, data TEXT NOT NULL, has_meal INTEGER NOT NULL,
      PRIMARY KEY(client, date)
    );
    CREATE TABLE IF NOT EXISTS monitor_weeks(
      client TEXT NOT NULL, week TEXT NOT NULL, data TEXT NOT NULL,
      PRIMARY KEY(client, week)
    );
    CREATE TABLE IF NOT EXISTS monitor_photos(
      id TEXT PRIMARY KEY, client TEXT NOT NULL, mime TEXT NOT NULL, bytes BLOB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS monitor_photos_client ON monitor_photos(client);
    CREATE TABLE IF NOT EXISTS monitor_alerts(
      id TEXT PRIMARY KEY, client TEXT NOT NULL, payload TEXT NOT NULL,
      created TEXT NOT NULL, closed TEXT
    );
    CREATE INDEX IF NOT EXISTS monitor_open ON monitor_alerts(closed) WHERE closed IS NULL;
    CREATE INDEX IF NOT EXISTS monitor_recent ON monitor_alerts(client, created);
    CREATE TABLE IF NOT EXISTS monitor_tracking(
      client TEXT PRIMARY KEY, last_date TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS monitor_followups(
      client TEXT NOT NULL, date TEXT NOT NULL, mode TEXT NOT NULL, missing TEXT NOT NULL,
      closed TEXT, actor TEXT, note TEXT, PRIMARY KEY(client,date)
    );
    CREATE INDEX IF NOT EXISTS monitor_pending ON monitor_followups(client,date) WHERE closed IS NULL;
    CREATE TRIGGER IF NOT EXISTS monitor_remove_followups AFTER DELETE ON records
    WHEN OLD.kind='clients'
    BEGIN
      DELETE FROM monitor_tracking WHERE client=OLD.id;
      DELETE FROM monitor_followups WHERE client=OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS monitor_remove_client AFTER DELETE ON records
    WHEN OLD.kind='clients'
    BEGIN
      DELETE FROM monitor_profiles WHERE client=OLD.id;
      DELETE FROM monitor_days WHERE client=OLD.id;
      DELETE FROM monitor_weeks WHERE client=OLD.id;
      DELETE FROM monitor_photos WHERE client=OLD.id;
      DELETE FROM monitor_alerts WHERE client=OLD.id;
    END;
  `);
  const limitMB = Number(process.env.MONITOR_PHOTO_LIMIT_MB || "1024");
  const quota = (Number.isFinite(limitMB) && limitMB >= 0 ? limitMB : 1024) * 1024 ** 2;
  const currentSettings = () => {
    const { id, ...settings } = record("settings", "monitor") || {};
    return { ...defaults, ...settings };
  };
  const staff = () => new Map(
    db.prepare("SELECT * FROM users WHERE active=1").all()
      .filter(monitorStaff)
      .map(({id,name,role}) => [id, {id,name,role,active:true}]),
  );
  const profileRow = db.prepare("SELECT data, expires FROM monitor_profiles WHERE client=?");
  const formExpiry = db.prepare("SELECT expires FROM monitor_form_links WHERE client=? AND expires>?");
  const revokeFormLink = db.prepare("DELETE FROM monitor_form_links WHERE client=?");
  const formOwner = db.prepare("SELECT client FROM monitor_form_links WHERE link_hash=? AND expires>?");
  const legacyUser = db.prepare(`SELECT MIN(id) AS id FROM users WHERE active=1
    AND role='nutritionist' AND name=? HAVING COUNT(*)=1`);
  function getProfile(client) {
    const row = profileRow.get(client.id);
    const saved = row ? JSON.parse(row.data) : {};
    const profile = { ...emptyProfile, ...saved };
    if (holdState(client.status)) profile.paused = true;
    // Once an explicit nutritionist has been chosen, never grant another account
    // access via a matching display name, including after an unassignment.
    if (!Object.hasOwn(saved, "nutritionistId")) {
      profile.legacyName = client.nutritionist || "";
      if (profile.legacyName) profile.nutritionistId = legacyUser.get(profile.legacyName)?.id || "";
    }
    if (row?.expires && row.expires > new Date().toISOString())
      profile.linkExpiresAt = row.expires;
    return profile;
  }
  function canSeeClient(u, c, profile) {
    if (!u || !c) return false;
    if (manage(u)) return true;
    if (u.role === "client") return c.id === u.clientId;
    const p = profile || getProfile(c);
    if (u.role === "teamleader") return u.id === p.leaderId;
    if (u.role === "coach") return u.id === p.coachId;
    if (u.role === "nutritionist") return u.id === p.nutritionistId || u.id === p.coachId;
    return false;
  }
  function activePortal(clientId, tokenHash) {
    if (!clientId || typeof tokenHash !== "string") return false;
    const row = db.prepare("SELECT data, expires FROM monitor_profiles WHERE client=? AND link_hash=?")
      .get(clientId, tokenHash);
    const now = new Date();
    if (!row || !row.expires || row.expires <= now.toISOString()) return false;
    const client = record("clients", clientId);
    const profile = JSON.parse(row.data);
    return !!(client && profile.consent && activePlan(client, profile, istDay(now)));
  }
  function portalClientId(req) {
    const key = bearerHash(req);
    const id = key && db.prepare("SELECT client FROM monitor_profiles WHERE link_hash=?").get(key)?.client;
    if (!id || !activePortal(id, key))
      fail("This check-in link is inactive or expired. Ask your coach for a new link.", 401);
    return id;
  }
  function viewer(req, u) {
    if (req.headers.authorization !== undefined) {
      const clientId = portalClientId(req);
      return { id: "client:" + clientId, name: "Client", role: "client", clientId };
    }
    if (!u) fail("Please log in.", 401);
    if (!monitorStaff(u)) fail("Monitoring access required.", 403);
    return u;
  }

  const dayQuery = db.prepare("SELECT data FROM monitor_days WHERE client=? AND date BETWEEN ? AND ? ORDER BY date");
  const lastMeal = db.prepare("SELECT MAX(date) AS date FROM monitor_days WHERE client=? AND has_meal=1 AND date<=?");
  const weekQuery = db.prepare("SELECT data FROM monitor_weeks WHERE client=? AND week<=? ORDER BY week");
  // A reminder scan only needs the latest activity and the selected week.
  const recentWeeks = db.prepare(`SELECT data FROM (
    SELECT data,week FROM monitor_weeks WHERE client=? AND week<=? ORDER BY week DESC LIMIT 2
  ) ORDER BY week`);
  const logQuery = db.prepare(`SELECT payload, created, closed FROM monitor_alerts
    WHERE client IN (SELECT value FROM json_each(?)) AND created<? ORDER BY created DESC LIMIT 100`);

  function daysFor(id, from, to) {
    return dayQuery.all(id, from, to).map((r) => JSON.parse(r.data));
  }
  // A Monday weigh-in must still be visible as of Tuesday when the client later
  // submits the weekly form. The two parts retain their own dates and authors.
  function weeksFor(id, date, query = weekQuery, portal = false) {
    const out = [];
    for (const row of query.all(id, monday(date))) {
      const { weekStart, measurement, form } = JSON.parse(row.data);
      const weight = measurement?.date <= date ? measurement : null;
      const feedback = form?.date <= date ? form : null;
      if (!weight && !feedback) continue;
      const { source, ...answers } = feedback || {};
      const latest = !feedback || (weight && (weight.date > feedback.date ||
        (weight.date === feedback.date && weight.at > feedback.at))) ? weight : feedback;
      out.push({
        weekStart, ...answers, date: latest.date, by: latest.by, at: latest.at,
        weight: weight?.weight ?? null, weightDate: weight?.date ?? null,
        weightSource: entrySource(weight), formSource: entrySource(feedback),
        ...(!portal ? { weightBy: weight?.by ?? null } : {}),
        formDate: feedback?.date ?? null, comments: feedback?.comments || "", completed: !!feedback,
        review: feedback?.review || "",
      });
    }
    return out;
  }
  function activityDate(id, date, weeks) {
    const meal = lastMeal.get(id, date).date;
    const checkin = weeks.at(-1)?.date;
    return meal && (!checkin || meal > checkin) ? meal : checkin;
  }

  // Today's overdue list rolls over at midnight. Unfinished days have their
  // own queue so resolving an alert cannot accidentally dismiss a follow-up.
  const tracking = db.prepare("SELECT client,last_date FROM monitor_tracking");
  const track = db.prepare(`INSERT INTO monitor_tracking(client,last_date) VALUES(?,?)
    ON CONFLICT(client) DO UPDATE SET last_date=excluded.last_date`);
  const stopTracking = db.prepare("DELETE FROM monitor_tracking WHERE client=?");
  const weekRecord = db.prepare("SELECT data FROM monitor_weeks WHERE client=? AND week=?");
  const queue = db.prepare(`INSERT INTO monitor_followups(client,date,mode,missing)
    VALUES(?,?,?,?) ON CONFLICT(client,date) DO NOTHING`);
  const pending = db.prepare(`SELECT client,date,missing FROM monitor_followups
    WHERE closed IS NULL AND date<? AND client IN (SELECT value FROM json_each(?))
    ORDER BY date, client`);
  const recentFollowups = db.prepare(`SELECT f.client AS clientId, f.date, f.note, f.closed, u.name AS byName
    FROM monitor_followups f LEFT JOIN users u ON u.id=f.actor
    WHERE f.actor IS NOT NULL AND f.closed<? AND f.client IN (SELECT value FROM json_each(?))
    ORDER BY f.closed DESC LIMIT 100`);
  function missed(client, date, mode, settings) {
    const {id} = client;
    const day = daysFor(id, date, date)[0] || emptyDay(date);
    const missing = slots.filter(slot => !day.meals[slot]);
    if (reviewDue(day, mode)) missing.push("feedback");
    if (dayOfWeek(date) === 0) {
      // Monday's rollover also closes out the weekly check-in on Sunday.
      const start = monday(date);
      const week = JSON.parse(weekRecord.get(id, start)?.data || "{}");
      settings ??= currentSettings();
      if (!week.measurement && !holdAt(client, shift(start, settings.weightDay - 1))) missing.push("weight");
      if (!week.form && !holdAt(client, shift(start, settings.formDay - 1))) missing.push("form");
    }
    return missing;
  }
  function rollOver(client, last, date, settings) {
    // The first sighting of an active client starts monitoring prospectively.
    // Bound catch-up after a long outage, and never cross a plan's start date.
    if (last) {
      const since = [last, shift(date, -31), client.startDate || "", lastResume(client,date)].sort().at(-1);
      for (let d = since; d < date; d = shift(d, 1)) {
        const missing = missed(client, d, settings.feedbackMode, settings);
        if (missing.length) queue.run(client.id, d, settings.feedbackMode, JSON.stringify(missing));
      }
    }
    track.run(client.id, date);
  }
  function updateFollowup(client, date, now) {
    const {id} = client;
    const task = db.prepare(`SELECT mode FROM monitor_followups
      WHERE client=? AND date=? AND closed IS NULL`).get(id, date);
    if (!task) return;
    const missing = missed(client, date, task.mode);
    db.prepare("UPDATE monitor_followups SET missing=?,closed=? WHERE client=? AND date=?")
      .run(JSON.stringify(missing), missing.length ? null : now.toISOString(), id, date);
  }
  function followupsFor(clients, today) {
    const active = new Map(clients.filter(c => c.active).map(c => [c.id, c.startDate]));
    return pending.all(today, JSON.stringify([...active.keys()]))
      .filter(task => task.date >= active.get(task.client))
      .map(task => ({ clientId: task.client, date: task.date, missing: JSON.parse(task.missing) }));
  }
  function snapshot(u, date = istDay(new Date()), duration = 90) {
    const portal = u?.role === "client";
    if (!portal && !monitorStaff(u)) fail("Monitoring access required.", 403);
    const access = portal ? null : monitorAccess(u);
    const now = new Date();
    const today = istDay(now);
    if (!checkinDate(date) || date > today) fail("Choose today or an earlier valid date.");
    if (!Number.isInteger(duration) || duration < 1 || duration > 366)
      fail("Choose a history range of 1–366 days.");
    const users = staff(), settings = currentSettings();
    const visibleUsers = new Set([u.id]);
    const clients = [];
    const clock = date < today ? "23:59" : istTime(now);
    const weekStart = monday(date);
    const history = portal || access.progress ? duration : Math.min(duration, access.reports || access.team ? 7 : 1);
    const from = shift(date, 1 - history);
    const input = portal ? [record("clients", u.clientId)] : rows("clients");
    for (const c of input) {
      if (!c) continue;
      const { legacyName, ...profile } = getProfile(c);
      if (!canSeeClient(u, c, profile)) continue;
      const service = serviceProgress(c,date,today);
      if (manage(u) && access.weekly) profile.formLinkExpiresAt = formExpiry.get(c.id, now.toISOString())?.expires ?? null;
      const days = daysFor(c.id, from, date);
      const weeks = weeksFor(c.id, date, weekQuery, portal);
      const day = days.at(-1)?.date === date ? days.at(-1) : emptyDay(date);
      const week = weeks.at(-1)?.weekStart === weekStart ? weeks.at(-1) : null;
      const { alerts, inactiveDays } = dueAlerts(
        c, profile, settings, day, week, users, clock, activityDate(c.id, date, weeks),
      );
      if (!portal) {
        for (const id of [profile.coachId, profile.nutritionistId, profile.leaderId]) visibleUsers.add(id);
      }
      const client = {
        id: c.id, name: c.name, phone: portal ? "" : c.phone || "",
        nutritionist: users.get(profile.nutritionistId)?.name || legacyName || "",
        startDate: c.startDate || "", endDate: planEndDate(c), status: c.status || "Active",
        planMonths: service.months, service,
        ...(!portal ? {servicePeriods:c.servicePeriods || []} : {}),
        archived: c.lifecycle === "old", lifecycle: c.lifecycle || "",
        active: activePlan(c, profile, date),
        profile: portal ? { ...profile, coachId: "", nutritionistId: "", leaderId: "" } : profile,
        days, weeks, inactiveDays, alerts: portal
          ? alerts.filter((a) => !["feedback", "inactive"].includes(a.type))
              .map(({ owner, ownerId, ...alert }) => alert)
          : alerts,
      };
      if (!portal) {
        const summary = meetingSummary(c,today);
        client.meetingSummary = can(u,"meetings") ? summary : {done:summary.done,total:summary.total};
        restrictDetails(client, access, date, weekStart);
      }
      clients.push(client);
    }
    const reminderLog = !access?.pending ? [] : logQuery
      .all(JSON.stringify(clients.map(c => c.id)), timestamp(shift(date, 1), "00:00"))
      .map(r => ({ ...JSON.parse(r.payload), createdAt: r.created, closedAt: r.closed }));
    return {
      today, date, weekStart, role: u.role, settings, clients,
      users: portal ? [] : [...users.values()].filter((user) => manage(u) || visibleUsers.has(user.id)),
      reminderLog,
      ...(access ? {access} : {}),
      ...(access?.pending ? {followupHistory:recentFollowups.all(timestamp(shift(date,1),"00:00"),
        JSON.stringify(clients.map(c=>c.id)))} : {}),
      ...(access?.pending && date === today ? { followups: followupsFor(clients, today) } : {}),
    };
  }

  function text(value, max, label) {
    if (value == null) return "";
    if (typeof value !== "string" || value.length > max)
      fail(label + " must be at most " + max + " characters.");
    return value.trim();
  }
  function number(value, label, min, max, whole = false) {
    const n = ["number", "string"].includes(typeof value) ? Number(value) : NaN;
    if (!Number.isFinite(n) || !String(value).trim() ||
        (whole && !Number.isInteger(n)) || n < min || n > max)
      fail("Enter " + label + " between " + min + " and " + max + ".");
    return n;
  }
  function saveSettings(input) {
    const next = currentSettings();
    for (const key of [...slots, "feedback"]) {
      if (!Object.hasOwn(input, key)) continue;
      if (typeof input[key] !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input[key]))
        fail("Enter a valid " + key + " time.");
      next[key] = input[key];
    }
    if (input.feedbackMode !== undefined) {
      if (!["daily", "meal"].includes(input.feedbackMode)) fail("Choose a feedback frequency.");
      next.feedbackMode = input.feedbackMode;
    }
    for (const key of ["weightDay", "formDay", "leaderAfter", "adminAfter"]) {
      if (input[key] === undefined) continue;
      next[key] = number(input[key], key, 1, key.endsWith("Day") ? 7 : 90, true);
    }
    if (next.leaderAfter >= next.adminAfter)
      fail("Admin escalation must be later than team leader escalation.");
    put("settings", { ...next, id: "monitor" });
  }
  // The Clients screen and monitoring controls use the same transaction as
  // the client write, including cancellation of reminders and private links.
  function reconcileClient(candidate, existing, user, now = new Date()) {
    const previous = holdState(existing?.status);
    const next = applyServiceStatus(candidate, existing, istDay(now));
    const state = holdState(next.status);
    if (previous === state) return next;
    if (!manage(user)) fail("Admin or operations manager access required.", 403);
    if (previous === "stopped" && state === "paused")
      fail("Resume the stopped service before pausing it.",409);
    if (previous && !state && next.status !== "Active")
      fail("Resume service before changing this status.",409);
    if (!state && next.endDate && !validDate(next.endDate)) fail("Invalid client end date after resuming.");
    db.prepare("UPDATE monitor_profiles SET data=json_set(data,'$.paused',json(?)) WHERE client=?")
      .run(state ? "true" : "false",next.id);
    // Clear the rollover cursor now, even if no reminder scan runs during a hold.
    stopTracking.run(next.id);
    if (state) {
      revoke(next.id);
      revokeFormLink.run(next.id);
      db.prepare("UPDATE monitor_alerts SET closed=? WHERE client=? AND closed IS NULL")
        .run(now.toISOString(),next.id);
    }
    audit(user,"monitor_service_" + (state || "resumed"),next.id);
    return next;
  }

  function changeService(c, user, input, now) {
    const today = istDay(now);
    if (input.date !== undefined && input.date !== today)
      fail("Service changes take effect today. Select today's date.");
    const { state } = serviceProgress(c,today);
    if (input.expectedState !== undefined && input.expectedState !== state)
      fail("Service status changed. Refresh before continuing.",409);
    const { action } = input;
    if (!["pause","stop","resume"].includes(action)) fail("Choose Pause, Stop or Resume.");
    const allowed = action === "pause" ? ["active"] : action === "stop" ? ["active","paused"] : ["paused","stopped"];
    if (!allowed.includes(state)) fail("This service change is unavailable. Refresh and check the plan.",409);
    const status = action === "pause" ? "Paused" : action === "stop" ? "Stopped" : "Active";
    const next = reconcileClient({ ...c, status, revision:(c.revision || 0) + 1 }, c, user, now);
    put("clients",next);
    return serviceProgress(next,today);
  }

  function saveProfile(c, profile, input, users, user, now) {
    if (profile.paused && ((input.consent === true && !profile.consent) ||
        ["goal", "startWeight", "targetWeight"].some(k => input[k] !== undefined)))
      fail("Resume service before updating the coaching profile.",409);
    if (input.expectedCoachId !== undefined && input.expectedCoachId !== profile.coachId)
      fail("Coach assignment changed. Refresh and try again.",409);
    // Token metadata is always controlled by issue/revoke, never by the form.
    const { linkExpiresAt, legacyName, ...p } = profile;
    if (legacyName !== undefined) delete p.nutritionistId;
    if (input.goal !== undefined) p.goal = text(input.goal, 1000, "Goal");
    for (const key of ["startWeight", "targetWeight"]) {
      if (input[key] === undefined) continue;
      p[key] = input[key] == null || input[key] === "" ? null :
        number(input[key], "weight (kg)", 1, 500);
    }
    for (const [key, roles] of Object.entries(assignments)) {
      if (input[key] === undefined) continue;
      if (input[key] !== "" && !roles.includes(users.get(input[key])?.role))
        fail("Choose an active team member in the correct role.");
      p[key] = input[key];
    }
    for (const key of ["consent", "paused"]) {
      if (input[key] === undefined) continue;
      if (typeof input[key] !== "boolean") fail("Invalid " + key + " setting.");
      p[key] = input[key];
    }
    if (p.paused !== profile.paused) {
      if (c.status === "Stopped") fail("Use Resume service to restart a stopped plan.",409);
      changeService(c,user,{action:p.paused ? "pause" : "resume"},now);
    }
    db.prepare(`INSERT INTO monitor_profiles(client,data) VALUES(?,?)
      ON CONFLICT(client) DO UPDATE SET data=excluded.data`).run(c.id, JSON.stringify(p));
    if (!p.consent || p.paused) {
      revoke(c.id);
      revokeFormLink.run(c.id);
    }
  }
  // Assignment is an access change. An admin can transfer a client on hold
  // without restarting the service or changing the rest of the profile.
  const coachById = db.prepare("SELECT * FROM users WHERE id=? AND role='coach' AND active=1");
  function assignCoach(client, expectedCoachId, newCoachId, user) {
    if (user.role !== "admin") fail("Admin access required.",403);
    if (!client || typeof expectedCoachId !== "string" || typeof newCoachId !== "string")
      fail("Choose a client and coach.");
    const users = new Map();
    if (newCoachId) {
      const coach = coachById.get(newCoachId);
      if (!monitorStaff(coach)) fail("Choose a coach with monitoring access.");
      users.set(newCoachId,coach);
    }
    saveProfile(client,getProfile(client),{expectedCoachId,coachId:newCoachId},users,user,new Date());
  }
  function revoke(id) {
    db.prepare("UPDATE monitor_profiles SET link_hash=NULL,expires=NULL WHERE client=?").run(id);
  }
  function issueLink(client, profile, now, formOnly = false) {
    if (!profile.consent) fail("Record client consent before issuing a private link.");
    if (!activePlan(client, profile, istDay(now)))
      fail("Only active clients can receive a check-in link.");
    const token = randomBytes(32).toString("base64url");
    const endDate = planEndDate(client);
    const end = validDate(endDate)
      ? Date.parse(timestamp(shift(endDate, 1), "00:00")) : Infinity;
    const expiresAt = new Date(Math.min(now.getTime() + 30 * DAY, end)).toISOString();
    if (formOnly) {
      db.prepare(`INSERT INTO monitor_form_links(client,link_hash,expires) VALUES(?,?,?)
        ON CONFLICT(client) DO UPDATE SET link_hash=excluded.link_hash,expires=excluded.expires`)
        .run(client.id, hash(token), expiresAt);
    } else {
      db.prepare("UPDATE monitor_profiles SET link_hash=?,expires=? WHERE client=?")
        .run(hash(token), expiresAt, client.id);
    }
    return { token, expiresAt };
  }
  function savePhoto(clientId, oldPhoto, value) {
    const { bytes, mime } = decodePhoto(value, fail);
    if (oldPhoto) db.prepare("DELETE FROM monitor_photos WHERE id=? AND client=?")
      .run(oldPhoto, clientId);
    const used = db.prepare("SELECT COALESCE(SUM(length(bytes)),0) AS size FROM monitor_photos").get().size;
    if (used + bytes.length > quota)
      fail("Photo storage is full. Ask your administrator to review the photo limit.", 507);
    const photoId = randomUUID();
    db.prepare("INSERT INTO monitor_photos(id,client,mime,bytes) VALUES(?,?,?,?)")
      .run(photoId, clientId, mime, bytes);
    return photoId;
  }
  function servePhoto(id, u, res) {
    if (u.role !== "client" && !can(u,"monitor-food")) fail("Food photos access required.",403);
    const row = db.prepare("SELECT client,mime FROM monitor_photos WHERE id=?").get(id);
    const c = row && record("clients", row.client);
    if (!c || !canSeeClient(u, c)) fail("Photo not found.", 404);
    if (!getProfile(c).consent) fail("Photo consent has been withdrawn.", 403);
    const { bytes } = db.prepare("SELECT bytes FROM monitor_photos WHERE id=?").get(id);
    res.writeHead(200, {
      "Content-Type": row.mime,
      "Content-Length": bytes.length,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    });
    res.end(bytes);
  }
  function saveDay(clientId, date, action, u, profile, input, now) {
    const day = daysFor(clientId, date, date)[0] || emptyDay(date);
    const meta = { at: now.toISOString(), by: u.name };
    const { slot } = input;
    if (action === "meal") {
      if (!slots.includes(slot)) fail("Choose a meal.");
      if (u.role === "client" && !input.photo) fail("Please add a meal photo.");
      if (input.photo && !profile.consent) fail("Record client consent before uploading photos.");
      const old = day.meals[slot];
      if (old && !input.photo) fail("Meal already recorded. Refresh to view it.", 409);
      const photoId = input.photo ? savePhoto(clientId, old?.photoId, input.photo) : null;
      day.meals[slot] = {
        photoId, ...meta, source: u.role === "client" ? "client" : "staff",
        note: text(input.note, 1000, "Meal note"),
      };
    } else {
      if (slot !== "daily" && !slots.includes(slot)) fail("Choose a feedback type.");
      if (slot !== "daily" && !day.meals[slot]) fail("Record this meal before reviewing it.");
      const note = text(input.text, 3000, "Feedback");
      if (!note) fail("Enter coach feedback.");
      day.feedback.push({ id: randomUUID(), slot, text: note, ...meta });
    }
    db.prepare(`INSERT INTO monitor_days(client,date,data,has_meal) VALUES(?,?,?,?)
      ON CONFLICT(client,date) DO UPDATE SET data=excluded.data,has_meal=excluded.has_meal`)
      .run(clientId, date, JSON.stringify(day), Number(Object.keys(day.meals).length > 0));
  }
  function saveWeek(id, date, u, input, now, formOnly = false) {
    const weekStart = monday(date);
    const row = weekRecord.get(id, weekStart);
    const week = row ? JSON.parse(row.data) : { weekStart };
    const meta = { date, at: now.toISOString(), by: u.name, source: u.role === "client" ? "client" : "manual" };
    const hasWeight = input.weight != null && input.weight !== "";
    const hasForm = formOnly || [...Object.keys(fields), "review", "comments"].some(key => Object.hasOwn(input, key));
    if (formOnly) {
      if (input.weekStart !== weekStart) fail("This week has changed. Reopen the form.", 409);
      if (week.form) fail("Feedback has already been received for this week.", 409);
      if (!hasWeight) fail("Enter your current weight in kg.");
    }
    if (!hasWeight && !hasForm) fail("Enter a weight or complete the weekly form.");
    if (hasWeight) {
      if (week.measurement?.date > date)
        fail("A later weight already exists. Select that date or a later one to make a correction.", 409);
      if (Object.hasOwn(input, "expectedWeight") && input.expectedWeight !== (week.measurement?.weight ?? null))
        fail("Weight was updated elsewhere. Refresh and check the latest weight before saving.", 409);
      const weight = number(input.weight, "weight (kg)", 1, 500);
      if (weight !== week.measurement?.weight) week.measurement = { ...meta, weight };
    }
    if (hasForm) {
      if (week.form?.date > date)
        fail("Later feedback already exists. Select that date or a later one to make a correction.", 409);
      const form = { ...meta };
      for (const [key, range] of Object.entries(fields)) {
        const value = input[key] === undefined ? week.form?.[key] : input[key];
        // Preserve older, unrated forms and unanswered optional habits on short-form edits.
        if (value === undefined && (key === "satisfaction" ? !formOnly :
            key !== "support" && (formOnly || week.form))) continue;
        form[key] = number(value, key, ...range);
      }
      form.review = text(input.review ?? week.form?.review, 2000, "Review");
      form.comments = text(input.comments ?? week.form?.comments, 3000, "Comments");
      week.form = form;
    }
    db.prepare(`INSERT INTO monitor_weeks(client,week,data) VALUES(?,?,?)
      ON CONFLICT(client,week) DO UPDATE SET data=excluded.data`)
      .run(id, weekStart, JSON.stringify(week));
  }

  function write(action, input, u, now) {
    if (!input || typeof input !== "object" || Array.isArray(input)) fail("Invalid submission.");
    if (["settings", "profile", "service", "issue-link", "revoke-link", "issue-form-link", "revoke-form-link"].includes(action) && !manage(u))
      fail("Admin or operations manager access required.", 403);
    if (u.role === "client" && !["meal", "weekly"].includes(action)) fail("Staff access required.", 403);
    if (u.role !== "client" && (!monitorStaff(u) ||
        (actionPages[action] && !can(u,"monitor-"+actionPages[action]))))
      fail("This monitoring action is unavailable for your account.",403);
    if (action === "issue-link" && !monitorAccess(u).fullLink)
      fail("All client check-in pages are required to share a full link.",403);
    const result = { ok: true };
    if (action === "settings") {
      saveSettings(input);
      audit(u, "monitor_settings", "monitor");
      return result;
    }
    const id = input.clientId ?? u.clientId;
    if (typeof id !== "string" || !id) fail("Choose a client.");
    if (u.role === "client" && id !== u.clientId) fail("Access to this client is restricted.", 403);
    const c = record("clients", id);
    if (!c) fail("Client not found.", 404);
    const users = staff(), profile = getProfile(c);
    if (!canSeeClient(u, c, profile)) fail("Access to this client is restricted.", 403);
    if (action === "service") return {ok:true, service:changeService(c,u,input,now)};
    if (action === "profile") {
      saveProfile(c, profile, input, users, u, now);
      if (input.consent !== undefined && input.consent !== profile.consent)
        audit(u, input.consent ? "monitor_consent_recorded" : "monitor_consent_withdrawn", id);
    }
    else if (action === "issue-link") Object.assign(result, issueLink(c, profile, now));
    else if (action === "revoke-link") revoke(id);
    else if (action === "issue-form-link") Object.assign(result, issueLink(c, profile, now, true));
    else if (action === "revoke-form-link") revokeFormLink.run(id);
    else {
      const today = istDay(now);
      const date = input.date ?? today;
      const end = planEndDate(c);
      if (profile.paused || holdAt(c,date))
        fail("Service is paused or stopped. Check-ins are unavailable for this date.",409);
      if (!checkinDate(date) || date > today || (c.startDate && date < c.startDate) ||
          (end && date > end))
        fail("Choose a check-in date within the client plan and no later than today.");
      if (u.role === "client" && date !== today)
        fail("Client check-ins are for today. Ask your coach about past dates.");
      if (action === "followup") {
        if (date >= today || !activePlan(c, profile, today))
          fail("Choose a past follow-up for an active client.");
        const note = text(input.note, 1000, "Follow-up note");
        const result = db.prepare(`UPDATE monitor_followups SET closed=?,actor=?,note=?
          WHERE client=? AND date=? AND closed IS NULL`).run(now.toISOString(), u.id, note, id, date);
        if (!result.changes) fail("This follow-up is no longer pending. Refresh to view updates.", 409);
      } else {
        if (action === "weekly") saveWeek(id, date, u, input, now);
        else saveDay(id, date, action, u, profile, input, now);
        const taskDate = action === "weekly" ? shift(monday(date), 6) : date;
        if (taskDate < today) updateFollowup(c, taskDate, now);
      }
    }
    audit(u, "monitor_" + action.replaceAll("-", "_"), id);
    return result;
  }

  // One open event per client, due date and task. Closing it never deletes its
  // audit history. Weekly reminders retain the same id throughout the week.
  const upsertAlert = db.prepare(`
    INSERT INTO monitor_alerts(id,client,payload,created) VALUES(?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,closed=NULL
    WHERE monitor_alerts.closed IS NOT NULL OR monitor_alerts.payload!=excluded.payload
  `);
  const closeAlert = db.prepare("UPDATE monitor_alerts SET closed=? WHERE id=?");
  function tick(now = new Date()) {
    const date = istDay(now), weekStart = monday(date), clock = istTime(now);
    const users = staff(), settings = currentSettings();
    const open = [];
    const inactive = new Map(tracking.all().map(r => [r.client, r.last_date]));
    const rollovers = [];
    for (const c of rows("clients")) {
      const profile = getProfile(c);
      if (!activePlan(c, profile, date)) continue;
      const last = inactive.get(c.id);
      inactive.delete(c.id);
      if (!last || last < date) rollovers.push([c, last]);
      const day = daysFor(c.id, date, date)[0] || emptyDay(date);
      const weeks = weeksFor(c.id, date, recentWeeks);
      const week = weeks.at(-1)?.weekStart === weekStart ? weeks.at(-1) : null;
      const { alerts } = dueAlerts(
        c, profile, settings, day, week, users, clock, activityDate(c.id, date, weeks),
      );
      open.push(...alerts);
    }
    const previous = new Map(db.prepare("SELECT id,payload FROM monitor_alerts WHERE closed IS NULL")
      .all().map((r) => [r.id, r.payload]));
    const changes = [];
    for (const alert of open) {
      const payload = JSON.stringify(alert);
      if (previous.get(alert.id) !== payload) changes.push([alert.id, alert.clientId, payload]);
      previous.delete(alert.id);
    }
    const stamp = now.toISOString();
    if (changes.length || previous.size || rollovers.length || inactive.size) transaction(() => {
      for (const [id, client, payload] of changes) upsertAlert.run(id, client, payload, stamp);
      for (const id of previous.keys()) closeAlert.run(stamp, id);
      for (const [client, last] of rollovers) rollOver(client, last, date, settings);
      for (const id of inactive.keys()) stopTracking.run(id);
    });
    if (onAlerts) {
      Promise.resolve().then(() => onAlerts(open))
        .catch(() => console.error("Could not dispatch PDC reminders. Will retry on the next tick."));
    }
    return open;
  }
  function runTick() {
    if (db.isOpen === false) return;
    try {
      tick();
    } catch (error) {
      // Neither a failed notifier nor a failed reminder scan should cause a
      // successfully committed check-in to be retried.
      console.error("PDC reminder scan failed.", error.code || "Retrying next minute.");
    }
  }
  // Legacy profile-only pauses did not record a start date. Freeze these once
  // on the first upgrade, without overwriting an established service period.
  const legacyHolds = rows("clients").filter(c =>
    !c.servicePeriods?.some(p => !p.to) && (holdState(c.status) || getProfile(c).paused));
  if (legacyHolds.length) transaction(() => {
    const now = new Date();
    for (const c of legacyHolds) {
      const status = holdState(c.status) ? c.status : "Paused";
      const next = reconcileClient({ ...c, status, revision:(c.revision || 0) + 1 },
        { ...c, status:"Active" }, { id:"system", role:"admin" }, now);
      put("clients",next);
    }
  });
  setImmediate(runTick).unref();
  setInterval(runTick, 60_000).unref();

  // A feedback-only link cannot read previous answers, photos or the full client portal.
  const formKeys = new Set(["weekStart", "weight", "review", "comments", ...Object.keys(fields)]);
  function formClient(req, now) {
    const key = bearerHash(req);
    const id = key && formOwner.get(key, now.toISOString())?.client;
    const client = id && record("clients", id);
    const profile = client && getProfile(client);
    if (!profile?.consent || !activePlan(client, profile, istDay(now)))
      fail("This feedback link is inactive or expired. Ask your coach for a new link.", 401);
    return client;
  }
  async function weeklyForm(req, json) {
    const now = new Date();
    const client = formClient(req, now);
    if (req.method === "GET") {
      const date = istDay(now), weekStart = monday(date);
      const entry = JSON.parse(weekRecord.get(client.id, weekStart)?.data || "{}");
      json({ name: client.name, date, weekStart, completed: !!entry.form });
      return true;
    }
    if (req.method !== "POST") fail("Method not allowed.", 405);
    const input = await body(req);
    if (!input || typeof input !== "object" || Array.isArray(input) ||
        Object.keys(input).some(key => !formKeys.has(key))) fail("Invalid feedback submission.");
    transaction(() => {
      // Check access again after reading the body. The link may have been revoked.
      const submitted = new Date();
      const { id } = formClient(req, submitted);
      const user = { id: "client:" + id, name: "Client", role: "client", clientId: id };
      saveWeek(id, istDay(submitted), user, input, submitted, true);
      audit(user, "monitor_weekly_form", id);
    });
    runTick();
    json({ ok: true });
    return true;
  }
  const actions = new Set(["profile", "service", "settings", "issue-link", "revoke-link", "issue-form-link",
    "revoke-form-link", "meal", "feedback", "weekly", "followup"]);
  async function route(req, url, session, json, res) {
    const { pathname: path, searchParams } = url;
    if (path !== "/api/monitor" && !path.startsWith("/api/monitor/")) return false;
    if (path === "/api/monitor/weekly-form") return weeklyForm(req, json);
    let u = viewer(req, session);
    if (req.method === "GET" && path === "/api/monitor") {
      const days = Number(searchParams.get("days") || 90);
      json(snapshot(u, searchParams.get("date") || undefined, days));
      return true;
    }
    const photo = path.match(/^\/api\/monitor\/photo\/([a-f0-9-]{36})$/);
    if (req.method === "GET" && photo) {
      servePhoto(photo[1], u, res);
      return true;
    }
    const action = path.slice("/api/monitor/".length);
    if (!actions.has(action)) fail("Monitoring endpoint not found.", 404);
    if (req.method !== "POST") fail("Method not allowed.", 405);
    const input = await body(req);
    // Validate again after a potentially slow upload, just before writing.
    if (u.role === "client") portalClientId(req);
    else {
      const fresh = db.prepare("SELECT * FROM users WHERE id=? AND role=? AND active=1").get(u.id, u.role);
      if (!fresh) fail("Please log in.", 401);
      if (Object.hasOwn(fresh,"pages")) u = {...u,pages:fresh.pages};
    }
    const result = transaction(() => write(action, input, u, new Date()));
    runTick();
    json(result);
    return true;
  }
  return { route, snapshot, canSeeClient, assignCoach, portalClientId, activePortal, reconcileClient, tick };
}
