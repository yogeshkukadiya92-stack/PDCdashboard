import { istDay, validDate } from "./crm-domain.js";
import { planEndDate, serviceProgress } from "./service-period.js";

// Generate each slot from the original date, so Jan 31 -> Feb 28 -> Mar 31.
// A reschedule edits one slot, never another slot that happens to share its date.
function anniversary(start, offset) {
  const d = new Date(start);
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + offset + 1, 0);
  d.setUTCDate(Math.min(d.getUTCDate(), day));
  return d.toISOString().slice(0, 10);
}

export function monthlyMeetings(client) {
  const prior = Array.isArray(client.meetings) ? client.meetings : [];
  const anchor = [prior[0]?.date, client.meetingDate, client.startDate].find(validDate);
  if (!anchor) return [];
  const end = planEndDate(client);
  const count = serviceProgress(client,anchor).months || Math.max(1,prior.length);
  return Array.from({ length: Math.min(60,count) }, (_, i) => {
    const saved = prior[i] || {};
    const suggested = anniversary(anchor,i);
    return {
      id: saved.id || `meeting-${i+1}-${anchor}`,
      date: validDate(saved.date) ? saved.date : end && suggested > end ? end : suggested,
      status: ["Done","Missed"].includes(saved.status) ? saved.status : "Pending",
      notes: saved.notes || "", weight: saved.weight || "", goal: saved.goal || "",
      ...(saved.time ? { time:saved.time, duration:saved.duration || 30, bookedBy:saved.bookedBy || "" } : {}),
    };
  });
}

export function meetingSummary(client, today = istDay(Date.now())) {
  const list = monthlyMeetings(client);
  const pending = list.filter(m => m.status === "Pending")
    .sort((a,b) => a.date.localeCompare(b.date));
  const next = pending.find(m => m.date >= today) || pending[0];
  return {
    total:list.length, done:list.filter(m => m.status === "Done").length,
    missed:list.filter(m => m.status === "Missed").length,
    scheduled:pending.filter(m => m.time).length,
    nextDate:next?.date || "", nextTime:next?.time || "",
  };
}
