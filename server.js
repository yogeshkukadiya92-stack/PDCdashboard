import { createZohoBooks } from "./zoho-books.js";
import {readLP,lpReports} from "./cfl-lp.js";
import { createMonitoring } from "./monitoring-api.js";
import { can, effectivePages, pageCatalog, validatePages } from "./access-policy.js";
import { createMonitorReports } from "./monitor-reports.js";
import { createReminders } from "./reminder-service.js";
import { createCalendar } from "./calendar.js";
import { createMeetings } from "./meeting-api.js";
import { referenceServices, orderServices } from "./service-catalog.js";
import { createGrowth } from "./growth.js";
import { createCallFlowApi } from "./callflow-api.js";
import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import {
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  validateLead,
  validateSale,
  outcomes,
  salesReport,
  phoneKey,
  validateService,
  callDuration,
  analyticsReport,
  validDate,
  istDay,
} from "./crm-domain.js";
const root = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.DATA_DIR || path.join(root, "data");
mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, "pdc.sqlite"));
db.exec(
  "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;",
);
db.exec(`CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,name TEXT NOT NULL,email TEXT UNIQUE NOT NULL,role TEXT NOT NULL,password TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS records(kind TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(kind,id));
CREATE TABLE IF NOT EXISTS audit(id TEXT PRIMARY KEY,actor_id TEXT NOT NULL,action TEXT NOT NULL,record_id TEXT NOT NULL,created_at TEXT NOT NULL);`);
if (!db.prepare("PRAGMA table_info(users)").all().some(c => c.name === "pages"))
  db.exec("ALTER TABLE users ADD COLUMN pages TEXT");
const now = () => new Date().toISOString();
const publicUser = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
  active: !!u.active,
});
const loginUser = u => ({ ...publicUser(u), pages: effectivePages(u) });
const rows = (kind) =>
  db
    .prepare("SELECT data FROM records WHERE kind=?")
    .all(kind)
    .map((r) => JSON.parse(r.data));
const record = (kind, id) => {
  const r = db
    .prepare("SELECT data FROM records WHERE kind=? AND id=?")
    .get(kind, id);
  return r ? JSON.parse(r.data) : null;
};
const put = (kind, data) =>
  db
    .prepare(
      "INSERT INTO records(kind,id,data) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data",
    )
    .run(kind, data.id, JSON.stringify(data));
const audit = (u, action, id) =>
  db
    .prepare("INSERT INTO audit VALUES(?,?,?,?,?)")
    .run(randomUUID(), u.id, action, id, now());
function transaction(fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
// Idempotent migration: keep existing counselling purchases and their reporting attribution.
transaction(() => {
  if (!record("migrations", "reference-services-2026-11")) {
    for (const [index, name] of referenceServices.entries()) {
      if (rows("services").some((s) => s.name.toLowerCase() === name.toLowerCase())) continue;
      put("services", {
        id: `reference-service-${index + 1}`,
        name,
        kind: "general",
        price: 0,
        months: 1,
        deliveryOwner: "",
        description: "",
        active: true,
        createdAt: now(),
        updatedAt: now(),
      });
    }
    put("migrations", { id: "reference-services-2026-11", completedAt: now() });
  }
  if (!record("services", "pdc"))
    put("services", {
      id: "pdc",
      name: "PDC counselling",
      kind: "pdc",
      price: 0,
      months: 3,
      deliveryOwner: "",
      description: "Personal diet counselling",
      active: true,
      createdAt: now(),
      updatedAt: now(),
    });
  for (const lead of rows("leads")) {
    if (lead.serviceId) continue;
    const name = String(lead.service || "PDC counselling").trim();
    let service = rows("services").find(
      (s) => s.name.toLowerCase() === name.toLowerCase(),
    );
    if (/^pdc(?: counselling)?$/i.test(name))
      service = record("services", "pdc");
    if (!service) {
      service = { ...record("services", "pdc"), id: randomUUID(), name };
      put("services", service);
    }
    put("leads", { ...lead, serviceId: service.id, service: service.name });
  }
  for (const kind of ["calls", "sales"])
    for (const item of rows(kind)) {
      const lead = record("leads", item.leadId);
      if (lead && !item.serviceId)
        put(kind, {
          ...item,
          serviceId: lead.serviceId,
          serviceName: lead.service,
          sourceName: lead.source,
          ...(kind === "sales" ? { serviceKind: "pdc" } : {}),
        });
    }
});
function activity(u, lead, type, text) {
  put("activities", {
    id: randomUUID(),
    leadId: lead.id,
    actorId: u.id,
    actorName: u.name,
    serviceId: lead.serviceId,
    sourceName: lead.source,
    type,
    text,
    createdAt: now(),
  });
}
function serviceFor(input, existing = null) {
  let service = input.serviceId
    ? record("services", input.serviceId)
    : rows("services").find(
        (s) =>
          s.name.toLowerCase() ===
          String(input.service || "")
            .trim()
            .toLowerCase(),
      );
  if (
    !service &&
    !input.serviceId &&
    (!input.service || /^pdc(?: counselling)?$/i.test(input.service))
  )
    service = record("services", "pdc");
  if (!service || (!service.active && existing?.serviceId !== service.id))
    fail("Choose an active service from Services.");
  return service;
}
function prepareLead(u, input, existing = null) {
  const service = serviceFor(input, existing);
  const lead = validateLead({
    ...input,
    serviceId: service.id,
    service: service.name,
    assignedTo:
      u.role === "salesperson"
        ? existing?.assignedTo || u.id
        : input.assignedTo,
  });
  if (
    lead.assignedTo &&
    !db
      .prepare(
        "SELECT id FROM users WHERE id=? AND role='salesperson' AND active=1",
      )
      .get(lead.assignedTo)
  )
    fail("Choose an active salesperson.");
  if (
    u.role === "teamleader" &&
    (!lead.assignedTo || !growth.memberIds(u).has(lead.assignedTo))
  )
    fail("Assign the lead to a member of your team.", 403);
  if (
    rows("leads").some(
      (l) =>
        l.id !== existing?.id &&
        phoneKey(l.phone) === lead.phone &&
        l.serviceId === lead.serviceId,
    )
  )
    fail("This mobile number already has a lead for this service.", 409);
  return lead;
}
function createLead(u, input) {
  const value = {
    ...prepareLead(u, input),
    id: randomUUID(),
    createdAt: now(),
    updatedAt: now(),
  };
  growth.assign(value);
  put("leads", value);
  activity(
    u,
    value,
    "created",
    `Lead added from ${value.source} for ${value.service}. Assigned to ${db.prepare("SELECT name FROM users WHERE id=?").get(value.assignedTo)?.name || "Unassigned"}.`,
  );
  audit(u, "lead_created", value.id);
  return value;
}
function passwordHash(password) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}
function verify(password, hash) {
  const [salt, key] = hash.split(":");
  const actual = scryptSync(password, salt, 64);
  return timingSafeEqual(actual, Buffer.from(key, "hex"));
}
function passwordValid(p) {
  if (typeof p !== "string" || p.length < 5 || p.length > 200)
    throw new Error("Use a password with 5–200 characters.");
}
function addUser(input) {
  const email = String(input.email || "")
    .trim()
    .toLowerCase();
  const name = String(input.name || "").trim();
  if (!/^\S+@\S+\.\S+$/.test(email) || !name || name.length > 120)
    throw new Error("Enter a name and valid email.");
  const pages = validatePages(input.role, input.pages);
  passwordValid(input.password);
  const id = randomUUID();
  db.prepare(
    "INSERT INTO users(id,name,email,role,password,pages) VALUES(?,?,?,?,?,?)",
  ).run(id, name, email, input.role, passwordHash(input.password), JSON.stringify(pages));
  return loginUser(db.prepare("SELECT * FROM users WHERE id=?").get(id));
}
if (
  !db.prepare("SELECT id FROM users LIMIT 1").get() &&
  process.env.ADMIN_EMAIL &&
  process.env.ADMIN_PASSWORD
) {
  addUser({
    name: process.env.ADMIN_NAME || "PDC Admin",
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
    role: "admin",
  });
}
const loginAttempts = new Map();
function fail(message, status = 400) {
  const e = new Error(message);
  e.status = status;
  throw e;
}
function admin(u) {
  if (u.role !== "admin") fail("Admin access required.", 403);
}
function requirePage(u, page) {
  if (!can(u,page)) fail("You do not have access to this page.",403);
}
function invalidateSessions(id) {
  db.prepare("DELETE FROM sessions WHERE user_id=?").run(id);
  db.prepare("DELETE FROM callflow_sessions WHERE user_id=?").run(id);
  db.prepare("DELETE FROM records WHERE kind='calendarOAuth' AND json_extract(data,'$.ownerId')=?").run(id);
}
function leadAccess(u, id) {
  const lead = record("leads", id);
  if (!lead) fail("Lead not found.", 404);
  if (!growth.canSee(u, lead)) fail("This lead is not assigned to you.", 403);
  return lead;
}
function body(req) {
  return new Promise((resolve, reject) => {
    let text = "";
    req.on("data", (chunk) => {
      text += chunk;
      if (Buffer.byteLength(text) > 2_000_000) {
        reject(
          Object.assign(new Error("Request is too large."), { status: 413 }),
        );
        req.destroy();
      }
    });
    req.on("end", () => {
      // A slow request may have been in progress when the admin revoked access.
      if (req.staffId && userFor(req)?.id !== req.staffId)
        return reject(Object.assign(new Error("Please log in again."), { status: 401 }));
      try {
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error("Invalid JSON."));
      }
    });
    req.on("error", reject);
  });
}
const hashToken = (t) => createHash("sha256").update(t).digest("hex");
function userFor(req) {
  const token = (req.headers.cookie || "")
    .split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith("pdc_session="))
    ?.slice(12);
  if (!token) return null;
  const session = db
    .prepare("SELECT * FROM sessions WHERE token=? AND expires>?")
    .get(hashToken(token), Date.now());
  if (!session) return null;
  const user = db
    .prepare("SELECT * FROM users WHERE id=? AND active=1")
    .get(session.user_id);
  return user ? loginUser(user) : null;
}
function cookie(req, token, maxAge) {
  const secure =
    req.socket.encrypted || req.headers["x-forwarded-proto"] === "https";
  return `pdc_session=${token}; Path=/; HttpOnly; SameSite=Strict;${secure ? " Secure;" : ""}${maxAge ? ` Max-Age=${maxAge};` : ""}`;
}
function teamRoster() {
  const counts = new Map(db.prepare(`SELECT json_extract(p.data,'$.coachId') AS coach, count(*) AS n
    FROM monitor_profiles p JOIN records r ON r.kind='clients' AND r.id=p.client GROUP BY coach`)
    .all().map(r => [r.coach, r.n]));
  return db.prepare("SELECT id,name,email,role,active,pages FROM users").all().map(member => ({
    ...loginUser(member),
    ...(member.role === "coach" ? { assignedCount: counts.get(member.id) || 0 } : {}),
  }));
}
function nutritionistClient(c,u) {
  if (can(u,"history")) return {
    ...c, payments: c.payments?.map(({ cash, ...payment }) => payment),
  };
  // A schedule can show meeting dates without the private notes and weigh-ins.
  const {id,name,phone,startDate,endDate,planMonths,serviceName,nutritionist,status,lifecycle,
    serviceAmount,receivedAmount,paymentMode,meetingDate,followUpDate} = c;
  return {id,name,phone,startDate,endDate,planMonths,serviceName,nutritionist,status,lifecycle,
    serviceAmount,receivedAmount,paymentMode,meetingDate,followUpDate,
    meetings:c.meetings?.map(({id,date,status,time,duration})=>({id,date,status,time,duration}))};
}
function snapshot(u) {
  // Never include sales notes, health observations or other departments in these accounts.
  if (["manager", "coach", "finance"].includes(u.role)) {
    const finance = u.role === "finance";
    const view = {
      user: loginUser(u), users: [], leads: [], calls: [], sales: [],
      services: [], nutritionists: [], activities: [], clients: [], audit: [],
    };
    if (finance) {
      if (can(u,"installments")) view.clients = rows("clients").map(financeClient);
      else if (can(u,"payments")) view.clients = rows("clients").map(c => ({
        id: c.id, name: c.name, serviceAmount: c.serviceAmount, receivedAmount: c.receivedAmount,
        paymentMode: c.paymentMode,
        collectionEntries: receiptEntries(c).map(({ id, date, amount, mode, note, cash }) => ({
          id, date, amount, mode,
          note: ["Opening received amount", "Adjustment (Added)", "Adjustment (Reduced)"].includes(note) ? note : "",
          ...(cash && { cash: { holder: cash.holder, deposit: cash.deposit } }),
        })),
      }));
      view.purchases = [];
      view.commissions = [];
      if (can(u,"purchases")) {
        const names = new Map(rows("leads").map(l => [l.id, l.name]));
        view.purchases = rows("sales").map(s => ({
          name: names.get(s.leadId), confirmedAt: s.confirmedAt, amount: s.amount, received: s.received,
        }));
      }
      if (!can(u,"commission")) return view;
      const statements = growth.dashboard({ ...u, role: "admin" }, now().slice(0, 7));
      view.commissions = statements.commissions.map(c => ({
        name: c.name, salesperson: statements.users.find(person => person.id === c.salespersonId)?.name,
        received: c.received, earned: c.earned, paid: c.paid, balance: c.balance,
      }));
    }
    return view;
  }
  const crm = can(u, "crm");
  const allLeads = crm ? rows("leads") : [];
  const leads =
    u.role === "admin"
      ? allLeads
      : ["salesperson", "teamleader"].includes(u.role)
        ? allLeads.filter((l) => growth.canSee(u, l))
        : [];
  const ids = new Set(leads.map((l) => l.id));
  const sales =
    u.role === "admin"
      ? rows("sales")
      : rows("sales").filter((s) => ids.has(s.leadId));
  const salesPage = crm || can(u,"operations") || can(u,"sales-reports");
  const clientPage = ["overview","clients","history","reminders"].some(page => can(u,page));
  const team = salesPage ? growth.memberIds(u) : new Set();
  return {
    user: loginUser(u),
    ...(u.role === "admin" ? { pageCatalog, lpEnabled: Boolean(process.env.CFL_LP_DATABASE_URL) } : {}),
    users: u.role === "admin" ? teamRoster() : db
      .prepare("SELECT * FROM users")
      .all()
      .map(publicUser)
      .filter((x) => team.has(x.id)),
    leads,
    calls: rows("calls").filter((c) => ids.has(c.leadId)),
    sales,
    services: salesPage ? orderServices(rows("services")) : [],
    nutritionists: !crm && !clientPage ? [] : [
      ...new Set([
        "Dr Luv Patel",
        "Dt Nilesh Lakhani",
        ...db
          .prepare(
            "SELECT name FROM users WHERE role='nutritionist' AND active=1",
          )
          .all()
          .map((u) => u.name),
      ]),
    ],
    activities: rows("activities").filter((a) => ids.has(a.leadId)),
    clients:
      u.role === "admin"
        ? rows("clients")
        : u.role === "nutritionist" && clientPage
          ? rows("clients").filter((c) => monitoring.canSeeClient(u, c)).map(c => nutritionistClient(c,u))
          : [],
    audit:
      u.role === "admin"
        ? db
            .prepare("SELECT * FROM audit ORDER BY created_at DESC LIMIT 100")
            .all()
        : [],
  };
}
const staticFiles = new Set([
  "index.html",
  "app.js",
  "crm.js",
  "sales-overview.js",
  "sales-summary.js",
  "crm-domain.js",
  "styles.css",
  "crm.css",
  "operations.js",
  "calendar-ui.js",
  "meetings.js", "meetings.css", "meeting-plan.js", "service-period.js",
  "monitoring.js", "monitor-metrics.js", "monitoring.css", "monitor-tools.js", "monitor-tools.css",
  "checkin.html", "checkins.js", "checkins.css", "reminders.js", "pdc-sw.js", "lucide.min.js",
  "weekly-form.html", "weekly-form.js", "weekly-form.css",
]);
const callflow = createCallFlowApi({
  db,
  rows,
  record,
  put,
  transaction,
  audit,
  verify,
  body,
  fail,
});
const growth = createGrowth({
  db,
  rows,
  record,
  put,
  transaction,
  audit,
  fail,
  body,
  admin,
  leadAccess,
  createLead,
  activity,
});
transaction(() => {
  for (const sale of rows("sales").filter((s) => s.confirmedAt)) {
    const lead = record("leads", sale.leadId);
    if (lead && !record("deliveries", sale.id)) {
      if (sale.commissionRate === undefined) sale.commissionRate = 0;
      growth.onConvert(lead, sale);
    }
  }
});
const calendar = createCalendar({
  db,
  rows,
  record,
  put,
  body,
  fail,
  audit,
  leadAccess,
});
const reminders = createReminders({ db, fail, body, audit });
const monitoring = createMonitoring({
  db, rows, record, put, transaction, audit, fail, body,
  onAlerts: alerts => reminders.schedule(alerts),
});
reminders.start(monitoring);
const monitorReports = createMonitorReports({ db, monitoring, body, fail, audit });
const meetings = createMeetings({ rows, record, put, transaction, audit, fail, body, monitoring, calendar });

function updateAssignments(actor, {coachId,changes}) {
  if (typeof coachId !== "string" || !Array.isArray(changes) || !changes.length || changes.length > 10000)
    fail("Choose a coach and at least one client.");
  const coach = db.prepare("SELECT role, pages FROM users WHERE id=? AND active=1 AND role='coach'").get(coachId);
  if (!can(coach,"monitor")) fail("Choose an active coach with monitoring access.");
  const seen = new Set();
  for (const change of changes) {
    const { clientId, expectedCoachId, assigned } = change || {};
    if (typeof clientId !== "string" || seen.has(clientId) || typeof assigned !== "boolean" ||
        typeof expectedCoachId !== "string" || assigned === (expectedCoachId === coachId))
      fail("Check your client selections.");
    seen.add(clientId);
    const client = record("clients", clientId);
    if (!client) fail("This client no longer exists. Refresh and try again.",409);
    monitoring.assignCoach(client, expectedCoachId, assigned ? coachId : "", actor);
    audit(actor, assigned ? "coach_assigned" : "coach_unassigned",clientId);
  }
  return {updated:seen.size};
}

function financeClient(c) {
  const { id, name, startDate, endDate, planMonths, serviceAmount, receivedAmount, payments, paymentMode, revision } = c;
  return { id, name, startDate, endDate, planMonths, serviceAmount, receivedAmount, payments, paymentMode, revision };
}

const indiaDate = () => istDay(new Date());

function receiptEntries(c) {
  if (Array.isArray(c.payments)) return c.payments.map((payment, index) => ({
    ...payment,
    id: payment.id || `legacy-${index}`,
    date: payment.date || c.startDate,
    mode: payment.mode || c.paymentMode || "Unknown",
    amount: Number(payment.amount || 0),
    note: payment.note || "",
  }));
  return Number(c.receivedAmount) > 0 ? [{
    id: "opening", date: c.startDate, mode: c.paymentMode || "Unknown",
    amount: Number(c.receivedAmount), note: "Opening received amount",
  }] : [];
}

function paymentClient(b) {
  const c = record("clients", String(b.clientId));
  if (!c) fail("Client not found.", 404);
  if ((c.revision || 0) !== b.revision) fail("Client changed. Refresh and retry.", 409);
  c.payments = receiptEntries(c);
  c.revision = (c.revision || 0) + 1;
  return c;
}

function cashHolder(u, value) {
  const holder = typeof value === "string" ? value.trim() : "";
  if (!holder || holder.length > 120) fail("Enter the name of the person holding the cash (up to 120 characters).");
  return { holder, recordedBy: u.name, recordedAt: now() };
}

function isCashReceipt(p) {
  return String(p.mode).trim().toLowerCase() === "cash" && Number(p.amount) > 0 && (Boolean(p.cash) || !/^Adjustment \(/.test(p.note || ""));
}

function recordInstallment(u, b) {
  const c = paymentClient(b);
  if (!validDate(b.date) || !["Online", "Cash", "Card", "UPI", "Bank Transfer"].includes(b.mode))
    fail("Choose a date and payment mode.");
  if (b.mode === "Cash" && b.date > indiaDate()) fail("Cash receipt date cannot be in the future.");
  const amount = Number(b.amount);
  const paise = Math.round(amount * 100);
  const received = Math.round(Number(c.receivedAmount || 0) * 100);
  if (!Number.isSafeInteger(paise) || paise <= 0 || Math.abs(amount * 100 - paise) > 0.00001 ||
      paise + received > Math.round(Number(c.serviceAmount || 0) * 100)) fail("Check the payment amount.");
  const cash = b.mode === "Cash" ? cashHolder(u, b.holder) : undefined;
  c.payments.push({ id: randomUUID(), date: b.date, mode: b.mode, amount: paise / 100,
    note: String(b.note || "").slice(0, 1000), ...(cash && { cash }) });
  c.receivedAmount = (received + paise) / 100;
  transaction(() => {
    put("clients", c);
    const sale = rows("sales").find(s => s.clientId === c.id);
    if (sale) put("sales", { ...sale, received: c.receivedAmount });
    audit(u, "installment_recorded", c.id);
  });
  return financeClient(c);
}

function updateCashReceipt(u, b) {
  const c = paymentClient(b);
  const payment = c.payments.find(p => p.id === b.paymentId);
  if (!payment || !isCashReceipt(payment)) fail("Cash receipt not found.", 404);
  if (payment.cash?.deposit) fail("This receipt is already deposited.", 409);
  const cash = cashHolder(u, b.holder);
  if (b.action === "deposit") {
    if (!validDate(b.date) || b.date > indiaDate() ||
        (payment.note !== "Opening received amount" && validDate(payment.date) && b.date < payment.date))
      fail("Enter a deposit date between the receipt date and today.");
    const reference = typeof b.reference === "string" ? b.reference.trim() : "";
    if (!reference || reference.length > 200) fail("Enter a bank deposit reference up to 200 characters.");
    cash.deposit = { date: b.date, reference, recordedBy: u.name, recordedAt: now() };
  } else if (b.action !== "holder") {
    fail("Choose a cash receipt action.");
  }
  payment.cash = { ...cash, history: [
    ...(payment.cash?.history || []),
    ...(payment.cash ? [{
      holder: payment.cash.holder, recordedBy: payment.cash.recordedBy, recordedAt: payment.cash.recordedAt,
    }] : []),
  ] };
  transaction(() => {
    put("clients", c);
    audit(u, cash.deposit ? "cash_deposited" : "cash_holder_recorded", payment.id);
  });
  return financeClient(c);
}

function validateImportedCash(payment) {
  const cash = payment.cash;
  const validCustody = entry => entry && typeof entry.holder === "string" &&
    entry.holder.trim().length > 0 && entry.holder.length <= 120 &&
    typeof entry.recordedBy === "string" && Number.isFinite(Date.parse(entry.recordedAt));
  const deposit = cash?.deposit;
  if (!isCashReceipt(payment) || !validCustody(cash) ||
      !Array.isArray(cash.history || []) || (cash.history || []).some(entry => !validCustody(entry)) ||
      (deposit && (!validDate(deposit.date) || deposit.date > indiaDate() ||
        typeof deposit.reference !== "string" || !deposit.reference.trim() || deposit.reference.length > 200 ||
        typeof deposit.recordedBy !== "string" || !Number.isFinite(Date.parse(deposit.recordedAt)))))
    fail("Invalid cash receipt in client backup.");
}

function protectCashReceipts(existing, incoming) {
  const tracked = receiptEntries(existing || {}).filter(p => p.cash);
  const byId = new Map(tracked.map(p => [p.id, p]));
  const seen = new Set();
  const payments = Array.isArray(incoming?.payments) ? incoming.payments : [];
  for (const payment of payments) {
    if (!payment) continue;
    const prior = byId.get(payment.id);
    if (!existing && payment.cash != null) validateImportedCash(payment);
    if ((existing && !prior && payment.cash != null) || (prior &&
        (seen.has(prior.id) || ["date", "mode", "amount", "note"].some(key => payment[key] !== prior[key]) ||
        JSON.stringify(payment.cash) !== JSON.stringify(prior.cash))))
      fail("Use Payments to manage tracked cash receipts.", 409);
    if (prior) seen.add(prior.id);
  }
  if (seen.size !== tracked.length) fail("Tracked cash receipts must be retained.", 409);
}

const zohoBooks = createZohoBooks({
  db, fail, getClient: id => record("clients", id), getReceipts: receiptEntries, audit,
});

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const p = url.pathname;
  const json = (data, status = 200) => {
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": p === "/api/callflow/user-directory" ? "private, no-store" : "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(JSON.stringify(data));
  };
  try {
    if (await calendar.callback(req, url, res)) return;
    if (p === "/api/health") return json({ ok: true });
    if (await callflow(req, url, json)) return;
    if (await growth.intake(req, url, json)) return;
    if (p.startsWith("/api/")) {
      if (
        !["GET", "HEAD"].includes(req.method) &&
        req.headers.origin &&
        req.headers.origin !==
          `${req.headers["x-forwarded-proto"] || "http"}://${req.headers.host}`
      )
        fail("Request origin does not match.", 403);
      if (p === "/api/auth/status" && req.method === "GET")
        return json({
          configured: !!db.prepare("SELECT id FROM users LIMIT 1").get(),
        });
      if (p === "/api/auth/login" && req.method === "POST") {
        const input = await body(req);
        const key = String(input.email || "")
          .trim()
          .toLowerCase();
        const attempt = loginAttempts.get(key) || { count: 0, until: 0 };
        if (attempt.until > Date.now() && attempt.count >= 8)
          fail("Too many attempts. Try again in 15 minutes.", 429);
        const u = db
          .prepare("SELECT * FROM users WHERE email=? AND active=1")
          .get(key);
        if (
          !u ||
          typeof input.password !== "string" ||
          input.password.length > 200 ||
          !verify(input.password, u.password) ||
          (input.role !== undefined && input.role !== u.role)
        ) {
          loginAttempts.set(key, {
            count: attempt.until > Date.now() ? attempt.count + 1 : 1,
            until: Date.now() + 900000,
          });
          fail("Incorrect email or password.", 401);
        }
        loginAttempts.delete(key);
        db.prepare("DELETE FROM sessions WHERE expires<?").run(Date.now());
        const token = randomBytes(32).toString("hex");
        const age = input.remember ? 604800 : 43200;
        db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(
          hashToken(token),
          u.id,
          Date.now() + age * 1000,
        );
        res.setHeader(
          "Set-Cookie",
          cookie(req, token, input.remember ? age : 0),
        );
        return json({ user: loginUser(u) });
      }
      const u = userFor(req);
      if (u && !req.headers.authorization) req.staffId = u.id;
      if (p === "/api/monitor/export" || p === "/api/monitor/ask") {
        if (!u || req.headers.authorization) fail("Staff login required.", 401);
        return await monitorReports(req, url, u, json, res);
      }
      if (p.startsWith("/api/reminders/")) return await reminders.route(req, url, u, json);
      if (p === "/api/monitor" || p.startsWith("/api/monitor/")) {
        if (await monitoring.route(req, url, u, json, res)) return;
        if (!res.headersSent) fail("Monitoring endpoint not found.", 404);
        return;
      }
      if (!u) fail("Please log in.", 401);
      if (p === "/api/auth/logout" && req.method === "POST") {
        db.prepare("DELETE FROM sessions WHERE token=?").run(
          hashToken(
            (req.headers.cookie || "")
              .split(";")
              .map((s) => s.trim())
              .find((s) => s.startsWith("pdc_session="))
              ?.slice(12) || "",
          ),
        );
        res.setHeader("Set-Cookie", cookie(req, "", -1));
        return json({ ok: true });
      }
      if (p === "/api/auth/password" && req.method === "POST") {
        const b = await body(req);
        const credentials = db.prepare("SELECT password FROM users WHERE id=?").get(u.id);
        if (!verify(String(b.currentPassword || ""), credentials.password))
          fail("Current password is incorrect.");
        passwordValid(b.password);
        db.prepare("UPDATE users SET password=? WHERE id=?").run(
          passwordHash(b.password),
          u.id,
        );
        invalidateSessions(u.id);
        audit(u, "password_changed", u.id);
        return json({ ok: true });
      }
      if (p === "/api/cfl-lp" && req.method === "GET") {
        if (u.role !== "admin") fail("Admin access required.", 403);
        requirePage(u,"crm");
        if (!process.env.CFL_LP_DATABASE_URL) fail("CFL LP connection is not configured.", 503);
        try {
          return json(await sharedLP(url.searchParams.get("refresh")==="1"));
        } catch {
          fail("CFL LP feed unavailable. Check the read-only connection.", 503);
        }
      }
      if (p === "/api/state" && req.method === "GET") {
        const state = snapshot(u);
        if (can(u, "installments")) {
          state.zohoBooks = { configured: zohoBooks.configured, documents: zohoBooks.list() };
        }
        return json(state);
      }
      if (p === "/api/finance/zoho-invoice-pdf" && req.method === "GET") {
        requirePage(u, "installments");
        const { pdf, filename } = await zohoBooks.invoicePdf(url.searchParams.get("reference"));
        res.writeHead(200, {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        });
        return res.end(pdf);
      }
      if (p === "/api/finance/zoho-invoice-finalize" && req.method === "POST") {
        requirePage(u, "installments");
        const { reference } = await body(req);
        return json(await zohoBooks.finalizeInvoice(u, reference));
      }
      if (p === "/api/finance/zoho-document" && req.method === "POST") {
        requirePage(u, "installments");
        return json(await zohoBooks.create(u, await body(req)));
      }
      if (p === "/api/finance/installment" && req.method === "POST") {
        requirePage(u,"installments");
        return json(recordInstallment(u, await body(req)));
      }
      if (p === "/api/finance/cash-receipt" && req.method === "POST") {
        requirePage(u,"payments");
        requirePage(u,"installments");
        return json(updateCashReceipt(u, await body(req)));
      }
      if (await calendar.route(req, url, u, json, res)) return;
      if (p === "/api/meetings" || p.startsWith("/api/meetings/"))
        return await meetings.route(req, url, u, json);
      if (["coach", "manager", "finance"].includes(u.role)) fail("Access denied.", 403);
      if (await growth.route(req, url, u, json)) return;
      if (p === "/api/coach-assignments") {
        admin(u);
        if (req.method === "GET") return json(db.prepare(`SELECT r.id,
          json_extract(r.data,'$.name') AS name, json_extract(r.data,'$.status') AS status,
          json_extract(r.data,'$.phone') AS phone, COALESCE(json_extract(p.data,'$.coachId'),'') AS coachId
          FROM records r LEFT JOIN monitor_profiles p ON p.client=r.id
          WHERE r.kind='clients' ORDER BY name COLLATE NOCASE, r.id`).all());
        if (req.method !== "POST") fail("Use GET or POST.",405);
        const input = await body(req);
        return json(transaction(()=>updateAssignments(u,input)));
      }
      if (p === "/api/users" && req.method === "POST") {
        admin(u);
        const b = await body(req);
        const created = transaction(() => {
          if (
            b.role === "nutritionist" &&
            db
              .prepare(
                "SELECT id FROM users WHERE role='nutritionist' AND lower(name)=lower(?)",
              )
              .get(String(b.name || "").trim())
          )
            fail("A nutritionist account with this name already exists.", 409);
          const user = addUser(b);
          audit(u, "user_created", user.id);
          return user;
        });
        return json(created, 201);
      }
      const userMatch = p.match(/^\/api\/users\/([^/]+)$/);
      if (userMatch && req.method === "PATCH") {
        admin(u);
        const b = await body(req);
        const target = db
          .prepare("SELECT * FROM users WHERE id=?")
          .get(userMatch[1]);
        if (!target) fail("User not found.", 404);
        const editingAccess = b.role !== undefined || b.pages !== undefined;
        const role = b.role === undefined ? target.role : b.role;
        if (editingAccess && target.role === "admin") fail("Admin access is fixed.",403);
        if (editingAccess && b.pages === undefined && role === target.role) fail("Select pages to save.");
        const pages = editingAccess ? validatePages(role,b.pages) : null;
        if (role === "nutritionist" && role !== target.role &&
            db.prepare("SELECT 1 FROM users WHERE role='nutritionist' AND lower(name)=lower(?)").get(target.name))
          fail("A nutritionist account with this name already exists.",409);
        if (b.password) passwordValid(b.password);
        if (b.active === false && target.id === u.id)
          fail("You cannot disable your own account.");
        transaction(() => {
          if (b.password) {
            db.prepare("UPDATE users SET password=? WHERE id=?").run(
              passwordHash(b.password),
              target.id,
            );
          }
          if (typeof b.active === "boolean") {
            db.prepare("UPDATE users SET active=? WHERE id=?").run(
              b.active ? 1 : 0,
              target.id,
            );
          }
          if (editingAccess) db.prepare("UPDATE users SET role=?, pages=? WHERE id=?")
            .run(role,JSON.stringify(pages),target.id);
          if (editingAccess || b.password || typeof b.active === "boolean") invalidateSessions(target.id);
          if (editingAccess || b.active === false) db.prepare("DELETE FROM push_devices WHERE owner=?").run(target.id);
          audit(
            u,
            editingAccess ? "user_permissions_changed" : b.password ? "user_password_reset" : "user_access_changed",
            target.id,
          );
        });
        return json({ ok: true });
      }
      if (p === "/api/services" && req.method === "POST") {
        admin(u);
        const input = validateService(await body(req));
        if (
          rows("services").some(
            (s) => s.name.toLowerCase() === input.name.toLowerCase(),
          )
        )
          fail("A service with this name already exists.", 409);
        const value = {
          ...input,
          id: randomUUID(),
          createdAt: now(),
          updatedAt: now(),
        };
        transaction(() => {
          put("services", value);
          audit(u, "service_created", value.id);
        });
        return json(value, 201);
      }
      const serviceMatch = p.match(/^\/api\/services\/([^/]+)$/);
      if (serviceMatch && req.method === "DELETE") {
        admin(u);
        const { expectedUpdatedAt } = await body(req);
        const id = serviceMatch[1];
        transaction(() => {
          const existing = record("services", id);
          if (!existing) fail("Service not found.", 404);
          if (id === "pdc") fail("The default PDC service can be archived from Edit.", 409);
          if (expectedUpdatedAt !== existing.updatedAt)
            fail("Service changed. Refresh and try again.", 409);
          const inUse = ["leads", "calls", "sales", "activities", "clients", "deliveries", "targets"]
            .some(kind => rows(kind).some(item => item.serviceId === id)) ||
            rows("profiles").some(profile => profile.serviceIds?.includes(id)) ||
            record("commissionRules", id);
          if (inUse) fail("This service is linked to existing records or settings. Archive it from Edit.", 409);
          db.prepare("DELETE FROM records WHERE kind='services' AND id=?").run(id);
          audit(u, "service_deleted", id);
        });
        return json({ ok: true });
      }
      if (serviceMatch && req.method === "PATCH") {
        admin(u);
        const b = await body(req);
        const existing = record("services", serviceMatch[1]);
        if (!existing) fail("Service not found.", 404);
        if (b.expectedUpdatedAt !== existing.updatedAt)
          fail("Service changed. Refresh and try again.", 409);
        const input = validateService({ ...existing, ...b });
        if (
          rows("services").some(
            (s) =>
              s.id !== existing.id &&
              s.name.toLowerCase() === input.name.toLowerCase(),
          )
        )
          fail("A service with this name already exists.", 409);
        if (
          input.kind !== existing.kind &&
          rows("sales").some((s) => s.serviceId === existing.id)
        )
          fail(
            "Service type cannot change after purchases have been recorded.",
          );
        const value = { ...existing, ...input, updatedAt: now() };
        transaction(() => {
          put("services", value);
          audit(u, "service_updated", value.id);
        });
        return json(value);
      }
      if (
        ["/api/reports", "/api/analytics"].includes(p) &&
        req.method === "GET"
      ) {
        requirePage(u,"sales-reports");
        const users = db.prepare("SELECT * FROM users").all().map(publicUser);
        const filters = {
          from: url.searchParams.get("from") || "",
          to: url.searchParams.get("to") || "",
          serviceId: url.searchParams.get("serviceId") || "",
          source: url.searchParams.get("source") || "",
          salesperson:
            u.role === "salesperson"
              ? u.id
              : url.searchParams.get("salesperson") || "",
        };
        const teamIds = growth.memberIds(u);
        const reportLeads = rows("leads").filter(
          (l) => u.role !== "teamleader" || teamIds.has(l.assignedTo),
        );
        const reportCalls = rows("calls").filter(
          (c) => u.role !== "teamleader" || teamIds.has(c.actorId),
        );
        const reportSales = rows("sales").filter(
          (s) => u.role !== "teamleader" || teamIds.has(s.salespersonId),
        );
        if (p === "/api/reports")
          return json(
            salesReport(
              users.filter((x) => u.role !== "teamleader" || teamIds.has(x.id)),
              reportLeads,
              reportCalls,
              reportSales,
              filters,
            ),
          );
        const report = analyticsReport(
          users.filter((x) => u.role !== "teamleader" || teamIds.has(x.id)),
          reportLeads,
          reportCalls,
          reportSales,
          rows("services"),
          filters,
          rows("activities"),
        );
        // Historical personal totals remain available after reassignment; contact details do not.
        if (u.role !== "admin") {
          const assigned = new Set(
            rows("leads")
              .filter((l) => growth.canSee(u, l))
              .map((l) => l.id),
          );
          report.effort = report.effort.filter((l) => assigned.has(l.id));
          const details = can(u,"crm");
          if (!details) report.effort = report.effort.map(({phone,lastNote,...summary}) => summary);
          report.calls = report.calls.map(c => {
            const own = assigned.has(c.leadId);
            if (own && details) return c;
            const {createdAt,actorName,serviceName,outcome,stage,durationSeconds} = c;
            return {createdAt,actorName,serviceName,outcome,stage,durationSeconds,
              leadName:own ? c.leadName : "Reassigned lead", notes:"",leadId:""};
          });
        }
        return json(report);
      }
      if (p === "/api/leads" || p.startsWith("/api/leads/")) requirePage(u,"crm");
      if (p === "/api/leads/import" && req.method === "POST") {
        admin(u);
        const b = await body(req);
        if (!Array.isArray(b.leads) || !b.leads.length || b.leads.length > 500)
          fail("Import 1–500 leads at a time.");
        const result = transaction(() =>
          b.leads.map((input, index) => {
            try {
              if (
                b.skipDuplicates &&
                rows("leads").some(
                  (l) =>
                    phoneKey(l.phone) === phoneKey(input.phone) &&
                    l.serviceId === serviceFor(input).id,
                )
              )
                return null;
              return createLead(u, input);
            } catch (error) {
              fail(`Row ${index + 1}: ${error.message}`, error.status || 400);
            }
          }),
        );
        return json(
          {
            count: result.filter(Boolean).length,
            skipped: result.filter((x) => !x).length,
          },
          201,
        );
      }
      if (p === "/api/leads" && req.method === "POST") {
        if (u.role === "nutritionist") fail("Sales access required.", 403);
        const b = await body(req);
        return json(
          transaction(() => createLead(u, b)),
          201,
        );
      }
      const match = p.match(
        /^\/api\/leads\/([^/]+)(?:\/(calls|sale|confirm|notes|payment|cancel-sale))?$/,
      );
      if (match) {
        let lead = leadAccess(u, match[1]);
        const action = match[2];
        const b = await body(req);
        lead = leadAccess(u, match[1]);
        if (b.expectedUpdatedAt && b.expectedUpdatedAt !== lead.updatedAt)
          fail("This lead changed. Refresh and try again.", 409);
        if (!action && req.method === "PATCH") {
          if (lead.stage === "Purchased")
            fail("Purchased leads cannot be edited.");
          const update = prepareLead(u, { ...lead, ...b }, lead);
          if (
            rows("sales").some((s) => s.leadId === lead.id) &&
            (update.serviceId !== lead.serviceId ||
              update.assignedTo !== lead.assignedTo)
          )
            fail(
              "Cancel the pending purchase before changing its service or salesperson.",
            );
          const previous = lead;
          lead = { ...lead, ...update, updatedAt: now() };
          transaction(() => {
            put("leads", lead);
            activity(
              u,
              lead,
              "updated",
              `Stage: ${previous.stage} → ${lead.stage}. Service: ${previous.service} → ${lead.service}. Assignee: ${db.prepare("SELECT name FROM users WHERE id=?").get(previous.assignedTo)?.name || "Unassigned"} → ${db.prepare("SELECT name FROM users WHERE id=?").get(lead.assignedTo)?.name || "Unassigned"}. Follow-up: ${lead.followUpAt || "none"}. ${lead.reason || ""}`,
            );
            audit(u, "lead_updated", lead.id);
          });
          return json(lead);
        }
        if (action === "notes" && req.method === "POST") {
          const text = String(b.text || "").trim();
          if (!text || text.length > 5000)
            fail("Enter a note up to 5000 characters.");
          transaction(() => {
            activity(u, lead, "note", text);
            audit(u, "lead_note_added", lead.id);
          });
          return json({ ok: true }, 201);
        }
        if (action === "cancel-sale" && req.method === "POST") {
          admin(u);
          const sale = rows("sales").find((s) => s.leadId === lead.id);
          if (!sale || sale.confirmedAt)
            fail("Only a pending purchase can be cancelled.");
          const reason = String(b.reason || "").trim();
          if (!reason) fail("Enter a cancellation reason.");
          transaction(() => {
            db.prepare("DELETE FROM records WHERE kind='sales' AND id=?").run(
              sale.id,
            );
            activity(
              u,
              lead,
              "purchase_cancelled",
              `Pending purchase cancelled: ${reason.slice(0, 1000)}`,
            );
            audit(u, "purchase_cancelled", lead.id);
          });
          return json({ ok: true });
        }
        if (action === "payment" && req.method === "POST") {
          admin(u);
          const sale = rows("sales").find((s) => s.leadId === lead.id);
          if (!sale?.confirmedAt)
            fail("Confirm the purchase before adding a payment.");
          if (sale.clientId)
            fail("Record PDC payments in the Payments section.");
          if ((sale.payments || []).some((p) => p.id === b.requestId))
            return json(sale);
          const amount = Number(b.amount);
          if (
            !Number.isFinite(amount) ||
            amount <= 0 ||
            amount > sale.amount - sale.received
          )
            fail(
              "Payment must be positive and no more than the pending balance.",
            );
          if (!String(b.note || "").trim())
            fail("Enter a payment reference or note.");
          if (!b.requestId || !/^[a-zA-Z0-9_-]{1,120}$/.test(b.requestId))
            fail("Payment request ID is required.");
          if ((sale.payments || []).some((p) => p.id === b.requestId))
            return json(sale);
          sale.received = Math.round((sale.received + amount) * 100) / 100;
          sale.payments = [
            ...(sale.payments || []),
            {
              id: b.requestId,
              amount,
              note: String(b.note).trim().slice(0, 1000),
              createdAt: now(),
              actorId: u.id,
            },
          ];
          transaction(() => {
            put("sales", sale);
            activity(
              u,
              lead,
              "payment",
              `Payment received: ₹${amount}. ${String(b.note).slice(0, 1000)}`,
            );
            audit(u, "payment_added", lead.id);
          });
          return json(sale);
        }
        if (action === "calls" && req.method === "POST") {
          if (lead.stage === "Purchased")
            fail("This lead has already purchased.");
          if (!outcomes.includes(b.outcome)) fail("Choose a call outcome.");
          if (!String(b.notes || "").trim())
            fail("Add a short note about this call.");
          const update = validateLead({
            ...lead,
            stage:
              b.stage ||
              (b.outcome === "Connected"
                ? "Connected"
                : b.outcome === "Invalid Number"
                  ? "Invalid Number"
                  : "Contact Attempted"),
            reason: b.reason || lead.reason,
            followUpAt: b.followUpAt ?? lead.followUpAt,
          });
          const call = {
            id: randomUUID(),
            leadId: lead.id,
            actorId: u.id,
            actorName: u.name,
            outcome: b.outcome,
            notes: String(b.notes).trim().slice(0, 5000),
            createdAt: now(),
            followUpAt: update.followUpAt,
            stage: update.stage,
            reason: update.reason,
            durationSeconds: callDuration(b.durationSeconds),
            serviceId: lead.serviceId,
            serviceName: lead.service,
            sourceName: lead.source,
          };
          transaction(() => {
            put("calls", call);
            put("leads", { ...lead, ...update, updatedAt: now() });
            audit(u, "call_logged", lead.id);
          });
          return json(call, 201);
        }
        if (action === "sale" && req.method === "POST") {
          if (
            lead.stage === "Purchased" ||
            rows("sales").some((s) => s.leadId === lead.id)
          )
            fail("A purchase already exists for this lead.", 409);
          if (!lead.assignedTo)
            fail("Assign a salesperson before recording a purchase.");
          const service = serviceFor(lead, lead);
          const saleInput = validateSale(b, service, [
            ...new Set([
              "Dr Luv Patel",
              "Dt Nilesh Lakhani",
              ...db
                .prepare(
                  "SELECT name FROM users WHERE role='nutritionist' AND active=1",
                )
                .all()
                .map((u) => u.name),
            ]),
          ]);
          if (saleInput.confirmed && u.role !== "admin")
            fail("Admin must confirm payment.", 403);
          const sale = {
            ...saleInput,
            id: randomUUID(),
            leadId: lead.id,
            salespersonId: lead.assignedTo,
            createdAt: now(),
            confirmedAt: saleInput.confirmed ? now() : "",
            clientId: service.kind === "pdc" ? randomUUID() : "",
            serviceId: lead.serviceId,
            serviceName: lead.service,
            serviceKind: service.kind,
            sourceName: lead.source,
            payments: [],
          };
          transaction(() => {
            put("sales", sale);
            if (sale.confirmedAt) convert(lead, sale);
            activity(
              u,
              lead,
              "purchase",
              sale.confirmedAt
                ? "Purchase confirmed."
                : "Purchase submitted for admin approval.",
            );
            audit(u, "purchase_recorded", lead.id);
          });
          return json(sale, 201);
        }
        if (action === "confirm" && req.method === "POST") {
          admin(u);
          const sale = rows("sales").find((s) => s.leadId === lead.id);
          if (!sale) fail("Purchase not found.", 404);
          if (sale.confirmedAt) fail("Purchase is already confirmed.", 409);
          sale.confirmedAt = now();
          sale.confirmed = true;
          transaction(() => {
            put("sales", sale);
            convert(lead, sale);
            activity(
              u,
              lead,
              "confirmed",
              "Admin confirmed purchase and payment.",
            );
            audit(u, "payment_confirmed", lead.id);
          });
          return json(sale);
        }
      }
      if (p === "/api/clients" && req.method === "PUT") {
        admin(u);
        const b = await body(req);
        if (
          !Array.isArray(b.clients) ||
          b.clients.length > 10000 ||
          !Array.isArray(b.deleted) ||
          b.deleted.length > 10000
        )
          fail("Invalid client data.");
        transaction(() => {
          for (const c of b.clients) {
            if (
              typeof c.id !== "string" ||
              !/^[a-zA-Z0-9_-]{1,120}$/.test(c.id) ||
              !c.name ||
              (c.phone != null && typeof c.phone !== "string")
            )
              fail("Invalid client.");
            if (c.serviceName != null && (typeof c.serviceName !== "string" || c.serviceName.length > 120))
              fail("Enter a service or disease name up to 120 characters.");
            if (c.startDate !== undefined && !validDate(c.startDate))
              fail("Enter a valid client start date.");
            if (
              c.endDate !== undefined &&
              (!validDate(c.endDate) ||
                (c.startDate && c.endDate < c.startDate))
            )
              fail("Client end date must be on or after start date.");
            if (
              c.planMonths !== undefined &&
              (!Number.isInteger(Number(c.planMonths)) ||
                Number(c.planMonths) < 1 ||
                Number(c.planMonths) > 60)
            )
              fail("Client duration must be 1–60 months.");
            if (
              c.payments !== undefined &&
              (!Array.isArray(c.payments) ||
                c.payments.some(
                  (p) => !p || !Number.isFinite(Number(p.amount)),
                ) ||
                Math.abs(
                  c.payments.reduce((sum, p) => sum + Number(p.amount), 0) -
                    Number(c.receivedAmount),
                ) > 0.01)
            )
              fail("Payment entries must match the received total.");
            const existing = record("clients", c.id);
            if (existing && (existing.revision || 0) !== (c.revision || 0))
              fail(
                "Another user changed this client. Refresh before editing.",
                409,
              );
            if (
              !Number.isFinite(Number(c.serviceAmount)) ||
              Number(c.serviceAmount) < 0 ||
              !Number.isFinite(Number(c.receivedAmount)) ||
              Number(c.receivedAmount) < 0 ||
              (Number(c.receivedAmount) > Number(c.serviceAmount) &&
                !(
                  existing &&
                  Number(existing.receivedAmount) ===
                    Number(c.receivedAmount) &&
                  Number(existing.serviceAmount) === Number(c.serviceAmount)
                ))
            )
              fail("Invalid payment amounts.");
            if (existing && ["Paused","Stopped"].includes(existing.status)) {
              // Client records also carry the payment ledger. Allow ledger edits without
              // accepting changes to coaching work while the service is frozen.
              const oldMeetings = existing.meetings || [];
              if (c.meetings != null && (!Array.isArray(c.meetings) || c.meetings.some((meeting,i) => {
                if (!meeting || typeof meeting !== "object") return true;
                const prior = oldMeetings[i];
                return (prior && meeting.date !== prior.date) ||
                  (meeting.status || "Pending") !== (prior?.status || "Pending") ||
                  ["notes","weight","goal"].some(k => String(meeting[k] ?? "") !== String(prior?.[k] ?? ""));
              }))) fail("Resume service before updating meetings.", 409);
              c.meetings = existing.meetings;
              c.meetingDate = existing.meetingDate;
              c.followUpDate = existing.followUpDate;
            }
            protectCashReceipts(existing, c);
            if (existing) zohoBooks.protectReceipts(existing, c);
            meetings.protectBookings(existing,c);
            put("clients", monitoring.reconcileClient(
              { ...c, revision: (existing?.revision || 0) + 1 }, existing, u,
            ));
            const sale = rows("sales").find((s) => s.clientId === c.id);
            if (sale) {
              sale.received = Number(c.receivedAmount);
              sale.amount = Number(c.serviceAmount);
              put("sales", sale);
            }
          }
          for (const item of b.deleted) {
            const existing = record("clients", item.id);
            protectCashReceipts(existing, null);
            if (existing) zohoBooks.protectReceipts(existing, null);
            meetings.protectBookings(existing,null);
            if (existing && (existing.revision || 0) !== (item.revision || 0))
              fail("Client was changed by another user. Refresh first.", 409);
            if (rows("sales").some((s) => s.clientId === item.id))
              fail(
                "Clients linked to a CRM purchase must be retained. Mark the client completed instead.",
              );
            db.prepare("DELETE FROM records WHERE kind=? AND id=?").run(
              "clients",
              item.id,
            );
          }
          audit(u, "clients_saved", "clients");
        });
        return json({ clients: rows("clients") });
      }
      if (p === "/api/clients/migrate" && req.method === "POST") {
        admin(u);
        const b = await body(req);
        if (!Array.isArray(b.clients) || b.clients.length > 10000)
          fail("Invalid client backup.");
        if (rows("clients").length)
          fail(
            "Server already contains clients. Import through the Clients backup workflow.",
            409,
          );
        transaction(() => {
          for (const c of b.clients) {
            if (
              typeof c.id !== "string" ||
              !/^[a-zA-Z0-9_-]{1,120}$/.test(c.id) ||
              !c.name ||
              (c.phone != null && typeof c.phone !== "string")
            )
              fail("Invalid client backup.");
            protectCashReceipts(null, c);
            meetings.protectBookings(null,c);
            put("clients", monitoring.reconcileClient(c, null, u));
          }
          audit(u, "clients_migrated", "clients");
        });
        return json({ ok: true, count: b.clients.length });
      }
      if (p === "/api/backup" && req.method === "GET") {
        admin(u);
        return json({
          ...snapshot(u),
          operations: Object.fromEntries(
            [
              "profiles",
              "settings",
              "targets",
              "deliveries",
              "renewals",
              "commissionRules",
              "commissionPayments",
              "messageTemplates",
              "messages",
              "intakeEvents",
              "assignment",
              "meetings",
            ].map((k) => [k, rows(k)]),
          ),
          version: 3,
          exportedAt: now(),
        });
      }
      fail("Endpoint not found.", 404);
    }
    if (!["GET", "HEAD"].includes(req.method)) fail("Method not allowed.", 405);
    const file = p === "/" ? "index.html" : p.slice(1);
    if (!staticFiles.has(file) && !/^assets\/[a-zA-Z0-9_.-]+$/.test(file))
      fail("Not found.", 404);
    const target = path.join(root, file === "lucide.min.js" ? "node_modules/lucide/dist/umd/lucide.min.js" : file);
    if (!existsSync(target)) fail("Not found.", 404);
    const types = {
      ".html": "text/html",
      ".js": "text/javascript",
      ".css": "text/css",
      ".webp": "image/webp",
      ".png": "image/png",
    };
    res.writeHead(200, {
      "Content-Type": types[path.extname(file)] || "application/octet-stream",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
      ...(["checkin.html","weekly-form.html"].includes(file) ? {
        "Content-Security-Policy": "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        "Cache-Control": "no-store",
      } : {}),
    });
    res.end(req.method === "HEAD" ? "" : readFileSync(target));
  } catch (e) {
    json(
      {
        error: e.message.includes("UNIQUE constraint")
          ? "This email already exists."
          : e.status
            ? e.message
            : e.message.includes("constraint")
              ? "Unable to save this record."
              : e.message,
      },
      e.status || 400,
    );
  }
});
function convert(lead, sale) {
  growth.onConvert(lead, sale);
  put("leads", {
    ...lead,
    stage: "Purchased",
    followUpAt: "",
    updatedAt: now(),
  });
  if (sale.serviceKind === "general") return;
  const start = new Date(`${sale.startDate}T00:00:00Z`);
  const end = new Date(start);
  const targetMonth = end.getUTCMonth() + sale.months;
  end.setUTCDate(1);
  end.setUTCMonth(targetMonth);
  const last = new Date(
    Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0),
  ).getUTCDate();
  end.setUTCDate(Math.min(start.getUTCDate(), last));
  end.setUTCDate(end.getUTCDate() - 1);
  put("clients", {
    id: sale.clientId,
    name: lead.name,
    phone: lead.phone,
    planMonths: sale.months,
    serviceAmount: sale.amount,
    receivedAmount: sale.received,
    paymentMode: sale.paymentMode,
    startDate: sale.startDate,
    endDate: end.toISOString().slice(0, 10),
    meetingDate: sale.startDate,
    nutritionist: sale.nutritionist,
    status: "Active",
    notes: `CRM: ${sale.plan}`,
    createdAt: now(),
    crmLeadId: lead.id,
    serviceId: sale.serviceId,
    serviceName: sale.serviceName,
  });
}
server.listen(Number(process.env.PORT || 3000), process.env.HOST || "0.0.0.0", () =>
  console.log(`PDC server ready on port ${server.address().port}`),
);

// All authorized admins read the same LP feed. Never persist it to disk.
let lpSnapshot, lpPending;
function sharedLP(force) {
  if (lpPending) return lpPending;
  if (!force && lpSnapshot && Date.now()-lpSnapshot.fetchedAt<60000) return lpSnapshot;
  lpPending=readLP().then(feed=>{
    lpSnapshot={...lpReports(feed),fetchedAt:Date.now()};
    return lpSnapshot;
  }).finally(()=>{lpPending=null;});
  return lpPending;
}
