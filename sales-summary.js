// Aggregate one authorized dataset at a time.
const closed = new Set(["Purchased", "Not Interested", "Invalid Number"]);
const contacted = new Set(["Connected", "Interested", "Proposal Sent", "Purchased", "Not Interested"]);
const ids = rows => [...new Set(rows.map(row => row.leadId))];
const paise = value => Math.round(Number(value || 0) * 100);

// Match the +05:30 calendar used for the inclusive report boundaries below.
export function salesMonthRange(value = "", now = new Date()) {
  const today = new Date(new Date(now).getTime() + 330 * 60000).toISOString().slice(0, 10);
  const current = today.slice(0, 7);
  const month = value === "" ? current : value;
  if (typeof month !== "string" || !/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(month) || month > current)
    throw new RangeError("Choose the current month or an earlier month in YYYY-MM format.");
  const from = month + "-01";
  const lastDay = new Date(from + "T00:00:00Z");
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  return { from, to: month === current ? today : lastDay.toISOString().slice(0, 10), monthly: true };
}

// Each lead belongs to one status. A submitted sale awaits approval even if prepaid.
export function statusOf(lead, sale, attempted, reached) {
  if (sale || lead.stage === "Purchased") {
    return sale?.confirmedAt && paise(sale.amount) > 0 && paise(sale.received) >= paise(sale.amount)
      ? "fullyPaid" : "paymentPending";
  }
  if (lead.stage === "Not Interested") return "notInterested";
  if (lead.stage === "Invalid Number") return "notConnected";
  if (lead.stage === "Deferred") return "decision";
  if (!reached && !contacted.has(lead.stage))
    return attempted || lead.stage === "Contact Attempted" ? "notConnected" : "pending";
  if (lead.stage === "Proposal Sent" || lead.priority === "Hot") return "highlyInterested";
  return lead.stage === "Interested" ? "interested" : "decision";
}

const personMetrics = {
  pendingLeads: 0, contactedLeads: 0, totalCalls: 0, talkSeconds: 0,
  completedFollowups: null, overdueFollowups: 0,
};

// A buyer can have several leads, and one lead can have several events.
// Keep distinct lead IDs alongside each metric as its contributions arrive.
function purchaseTotals() {
  return {
    buyers: new Set(), booked: 0, paid: 0,
    groups: { convertedClients: new Set(), amountReceived: new Set(), pendingPayment: new Set() },
  };
}

function bucket(table, key, name, initial = { leads: 0 }) {
  if (!table.has(key)) {
    const row = { name, ...initial, ...purchaseTotals() };
    for (const metric of Object.keys(initial)) row.groups[metric] = new Map();
    table.set(key, row);
  }
  return table.get(key);
}

function contribute(row, metric, leadId, amount = 1) {
  row[metric] = (row[metric] ?? 0) + amount;
  const values = row.groups[metric];
  values.set(leadId, (values.get(leadId) || 0) + amount);
}

function leadGroups(row, showBooked) {
  const groups = Object.fromEntries(Object.entries(row.groups).map(([metric, values]) => [metric, [...values.keys()]]));
  if (showBooked) groups.bookedRevenue = groups.convertedClients;
  return groups;
}

function drilldowns(table, forPeople = false) {
  return Array.from(table, ([id, row]) => {
    const entry = { id: String(id), groups: leadGroups(row, forPeople) };
    if (forPeople) {
      const { totalCalls, talkSeconds, completedFollowups } = row.groups;
      entry.contributions = { totalCalls, talkSeconds, completedFollowups };
    }
    return entry;
  });
}

function rows(table, showBooked = false) {
  return Array.from(table.values(), ({ buyers, booked, paid, groups, ...row }) => ({
    ...row, convertedClients: buyers.size,
    ...(showBooked ? { bookedRevenue: booked / 100 } : {}),
    amountReceived: paid / 100, pendingPayment: (booked - paid) / 100,
  }));
}

export function salesSummary(
  { lp, user, users = [], services = [], leads = [], calls = [], sales = [], completedFollowups },
  { from = "", to = "", monthly = false, filterByCreation = monthly, owner = "", service = "", now = new Date() } = {},
) {
  // Inclusive calendar dates in India. Unbounded reports include all recorded activity.
  const start = from ? Date.parse(from + "T00:00:00+05:30") : -Infinity;
  const end = to ? Date.parse(to + "T23:59:59.999+05:30") : Infinity;
  const inPeriod = value => {
    const time = new Date(value).getTime();
    return time >= start && time <= end;
  };
  // Visible lead histories may also include another team's past calls.
  const team = user?.role === "teamleader" ? new Set([user.id, ...users.map(u => u.id)]) :
    user?.role === "salesperson" ? new Set([user.id]) :
    user?.role && user.role !== "admin" ? new Set() : null;
  // An actor's historical event cannot bring an out-of-scope lead into a table.
  // Owner and service filters still use the values recorded on the event itself.
  const byId = new Map(leads.filter(l => !team || team.has(l.assignedTo)).map(l => [l.id, l]));
  const matches = (person, product) =>
    (!team || team.has(person)) &&
    (!owner || (owner === "unassigned" ? !person : owner === person)) &&
    (!service || service === product);
  const groups = {
    newLeads: [], contactedLeads: [],
    completedFollowups: [], overdueFollowups: [],
  };
  const status = {
    pending: [], notConnected: [], decision: [], interested: [],
    highlyInterested: [], paymentPending: [], fullyPaid: [], notInterested: [],
  };
  // Use the very same groups in the overview, the status list and the lead filters.
  groups.pendingLeads = status.pending;
  groups.highlyInterested = status.highlyInterested;
  const people = new Map(), products = new Map(), sources = new Map();
  const names = new Map(users.map(u => [u.id, u.name]));
  if (user?.name) names.set(user.id, user.name);
  const servicesById = new Map(services.map(s => [s.id, s.name]));
  const person = (id, actorName) => bucket(people, id || "unassigned",
    id ? names.get(id) || actorName || "Former salesperson" : "Unassigned", personMetrics);
  function product(lead, sale) {
    const id = sale?.serviceId || lead.serviceId;
    const name = sale?.serviceName || servicesById.get(id) ||
      (id === lead.serviceId && lead.service) || "Other";
    return bucket(products, id || name, name);
  }
  function source(lead, sale) {
    const name = sale?.sourceName || lead.source || "Other";
    return bucket(sources, name, name);
  }
  // Daily and monthly views scope status by lead creation date.
  // Keep earlier leads in byId for calls, completions and purchases below.
  const saleByLead = new Map(sales.map(s => [s.leadId, s]));
  const attempted = new Set(calls.map(c => c.leadId));
  const reached = new Set(calls.filter(c => c.outcome === "Connected").map(c => c.leadId));
  const queues=lp ? {dueLeads:[],freshLeads:[],dueReminders:[],scheduledReminders:[],totalLeads:[],ringing:[]} : null;
  const istDay=t=>Math.floor((t+19800000)/86400000);
  const asOf = new Date(now).getTime();
  for (const lead of leads) {
    if (!matches(lead.assignedTo, lead.serviceId)) continue;
    const createdInPeriod = inPeriod(lead.createdAt);
    if (queues) {
      if (createdInPeriod) {
        queues.totalLeads.push(lead.id);
        if (Date.parse(lead.createdAt)<=asOf-4*3600000) queues.dueLeads.push(lead.id);
        else if (Date.parse(lead.createdAt)<=asOf) queues.freshLeads.push(lead.id);
      }
      for (const t of lead.reminders || []) {
        if (!inPeriod(t)) continue;
        const list=Date.parse(t)<=asOf ? queues.dueReminders : queues.scheduledReminders;
        if (list.at(-1)!==lead.id) list.push(lead.id);
      }
      const r=lead.ringing;
      if (r && r.last<=asOf && !(Date.parse(lead.createdAt)>r.last) && (inPeriod(asOf)||inPeriod(r.last))) {
        const day=istDay(asOf)-istDay(r.first)+1;
        if (day<3 || (day===3 && istDay(r.last)!==istDay(asOf))) queues.ringing.push(lead.id);
      }
    }
    if (filterByCreation && !createdInPeriod) continue;
    const rep = person(lead.assignedTo);
    if (createdInPeriod) {
      groups.newLeads.push(lead.id);
      contribute(product(lead), "leads", lead.id);
      contribute(source(lead), "leads", lead.id);
    }
    const stage = statusOf(lead, saleByLead.get(lead.id), attempted.has(lead.id), reached.has(lead.id));
    status[stage].push(lead.id);
    const open = !closed.has(lead.stage);
    if (stage === "pending") {
      contribute(rep, "pendingLeads", lead.id);
    } else if (stage !== "notConnected" || reached.has(lead.id)) {
      groups.contactedLeads.push(lead.id);
      contribute(rep, "contactedLeads", lead.id);
    }
    if (!open) continue;
    if (lead.followUpAt && Date.parse(lead.followUpAt) <= asOf) {
      groups.overdueFollowups.push(lead.id);
      contribute(rep, "overdueFollowups", lead.id);
    }
  }

  // Calls and purchases keep their recorded salesperson and service even
  // when the lead is subsequently reassigned or its service changes.
  const attempts = calls.filter(c => byId.has(c.leadId) && inPeriod(c.createdAt) &&
    matches(c.actorId, c.serviceId || byId.get(c.leadId).serviceId));
  // Absent completion history means tracking is unavailable, not zero completions.
  const completed = completedFollowups?.filter(f => byId.has(f.leadId) && inPeriod(f.createdAt) &&
    matches(f.actorId, f.serviceId || byId.get(f.leadId).serviceId));
  if (completed) {
    groups.completedFollowups = ids(completed);
    for (const f of completed) contribute(person(f.actorId), "completedFollowups", f.leadId);
  }
  const connected = attempts.filter(c => c.outcome === "Connected");
  const timed = connected.filter(c => c.durationSeconds > 0);
  for (const c of attempts) contribute(person(c.actorId, c.actorName), "totalCalls", c.leadId);
  for (const c of timed) contribute(person(c.actorId, c.actorName), "talkSeconds", c.leadId, Number(c.durationSeconds));
  groups.totalCalls = ids(attempts);
  groups.connectedCalls = ids(connected);
  groups.talkSeconds = ids(timed);
  groups.connectionRate = groups.totalCalls;

  // Receipts are cumulative on purchases confirmed during the selected period.
  // Multiple services bought by one person count once toward converted clients.
  const purchases = sales.filter(s => byId.has(s.leadId) && s.confirmedAt && inPeriod(s.confirmedAt) &&
    matches(s.salespersonId, s.serviceId || byId.get(s.leadId).serviceId));
  const totals = purchaseTotals();
  for (const sale of purchases) {
    const lead = byId.get(sale.leadId);
    const phone = String(lead.phone || "").replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, "");
    const booked = paise(sale.amount), paid = paise(sale.received);
    for (const row of [totals, person(sale.salespersonId), product(lead, sale), source(lead, sale)]) {
      row.buyers.add(phone || sale.leadId);
      row.booked += booked;
      row.paid += paid;
      row.groups.convertedClients.add(sale.leadId);
      if (paid > 0) row.groups.amountReceived.add(sale.leadId);
      if (booked > paid) row.groups.pendingPayment.add(sale.leadId);
    }
  }
  Object.assign(groups, leadGroups(totals, true));

  const counts={};
  if (queues) {
    Object.assign(groups,queues);
    for(const [key,items] of Object.entries(queues)) counts[key]=items.length;
    if(leads.some(l=>!l.reminders)) counts.dueReminders=counts.scheduledReminders=null;
  }
  return {
    ...counts,
    pendingLeads: groups.pendingLeads.length,
    newLeads: groups.newLeads.length,
    contactedLeads: groups.contactedLeads.length,
    highlyInterested: groups.highlyInterested.length,
    totalCalls: attempts.length,
    connectedCalls: connected.length,
    talkSeconds: timed.reduce((n,c) => n + Number(c.durationSeconds), 0),
    connectionRate: attempts.length ? Math.round(1000 * connected.length / attempts.length) / 10 : null,
    completedFollowups: completed?.length ?? null,
    overdueFollowups: groups.overdueFollowups.length,
    convertedClients: totals.buyers.size,
    bookedRevenue: totals.booked / 100,
    amountReceived: totals.paid / 100,
    pendingPayment: (totals.booked - totals.paid) / 100,
    groups,
    breakdown: {
      status: Object.entries(status).map(([key, ids]) => ({ key, ids })),
      people: rows(people, true).map(row => completed && row.completedFollowups == null
        ? {...row, completedFollowups:0} : row),
      products: rows(products),
      sources: rows(sources),
      drilldowns: {
        people: drilldowns(people, true),
        products: drilldowns(products),
        sources: drilldowns(sources),
      },
    },
  };
}
