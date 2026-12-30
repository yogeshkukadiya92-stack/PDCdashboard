import { validDate } from "./crm-domain.js";

// Inputs are calendar dates in India. Date-only ISO strings parse at UTC midnight,
// so subtraction handles February, varying month lengths and year boundaries.
const DAY = 86_400_000;
const daysBetween = (first, last) => (Date.parse(last) - Date.parse(first)) / DAY;
const later = (a, b) => a > b ? a : b;
const earlier = (a, b) => a < b ? a : b;
export const holdState = status => status === "Paused" ? "paused" : status === "Stopped" ? "stopped" : "";
export const holdAt = (client, date) => client.servicePeriods?.find(
  p => p.from <= date && (!p.to || date < p.to),
);
export const lastResume = (client, date) =>
  client.servicePeriods?.findLast(p => p.to && p.to <= date)?.to || "";

// Older records can have only a start and plan length. Match CRM conversion:
// clamp the anniversary to the target month, then include up to the day before it.
export function planEndDate({ startDate, endDate, planMonths }) {
  if (endDate) return endDate;
  const months = Number(planMonths);
  if (!validDate(startDate) || !Number.isInteger(months) || months < 1 || months > 60) return "";
  const end = new Date(startDate);
  const day = end.getUTCDate();
  end.setUTCMonth(end.getUTCMonth() + months + 1, 0);
  end.setUTCDate(Math.min(day, end.getUTCDate()) - 1);
  return end.toISOString().slice(0,10);
}

export function serviceState(client, date) {
  const held = holdState(client.status);
  if (held) return held;
  const period = holdAt(client, date);
  if (period) return period.stoppedOn && date < period.stoppedOn ? "paused" : period.state;
  const end = planEndDate(client);
  return client.lifecycle === "old" || (client.status && client.status !== "Active") ||
    client.startDate > date || (end && end < date) ? "outside" : "active";
}

// The pause date counts as the current service day. On resume the day number
// is unchanged. The next calendar day advances it normally.
export function serviceProgress(client, date, today = date) {
  const { startDate:start, servicePeriods:periods = [] } = client;
  const end = planEndDate(client);
  const state = serviceState(client,date);
  const hold = holdState(client.status) ? periods.at(-1) : holdAt(client,date);
  const result = {
    state, currentState:date === today ? state : serviceState(client,today), since:hold?.from || "",
    elapsed:null, total:null, remaining:null,
    months:Number.isInteger(+client.planMonths) && +client.planMonths > 0 ? +client.planMonths : null,
  };
  if (!validDate(start) || !validDate(end) || start > end) return result;
  const through = earlier(date,end);
  let total = daysBetween(start,end) + 1;
  let elapsed = daysBetween(start,through) + 1;
  for (const {from, to} of periods) {
    const freeze = later(start,from);
    // Closed periods have already extended the end date. An open period
    // freezes only the numerator until we know its final duration.
    if (to) total -= Math.max(0,daysBetween(freeze,earlier(to,end)));
    elapsed -= Math.max(0,daysBetween(freeze,to ? earlier(to,through) : through));
  }
  result.total = total;
  result.elapsed = Math.max(0,Math.min(total,elapsed));
  result.remaining = total - result.elapsed;
  // Infer a label only for near-month plans. Counters always use exact dates.
  const months = Math.round(total * 12 / 365.2425);
  if (months > 0 && Math.abs(total - months * 365.2425 / 12) <= Math.max(3,months / 2))
    result.months ??= months;
  return result;
}

// The application owns the history. A generic client edit cannot replace
// earlier holds or invent a backdated pause.
export function applyServiceStatus(candidate, existing, today) {
  const next = { ...candidate };
  delete next.service;
  delete next.servicePeriods;
  if (holdState(existing?.status)) {
    // Ledger edits and resume requests must use the original, frozen schedule.
    next.status ||= existing.status;
    for (const key of ["startDate","endDate","planMonths"]) next[key] = existing[key];
    if (next.status === "Active" && next.lifecycle === "old") next.lifecycle = "active";
  }
  const periods = (existing?.servicePeriods || []).map(p => ({...p}));
  const current = periods.at(-1);
  const state = holdState(next.status);
  if (!next.endDate && (state || current)) {
    const end = planEndDate(next);
    if (end) next.endDate = end;
  }
  if (current && !current.to) {
    if (!state) {
      current.to = today;
      const first = later(current.from, next.startDate || "");
      if (validDate(next.endDate) && first <= next.endDate && first < today) {
        const extended = new Date(Date.parse(next.endDate) + daysBetween(first,today) * DAY);
        next.endDate = extended.toISOString().slice(0,10);
      }
      if (current.from === today) periods.pop();
    } else if (current.state !== state) {
      // Escalating a pause to a stop does not restart the counter.
      current.stoppedOn = today;
      current.state = state;
    }
  } else if (state) {
    periods.push({from:today,to:null,state});
  }
  if (periods.length) next.servicePeriods = periods;
  return next;
}
