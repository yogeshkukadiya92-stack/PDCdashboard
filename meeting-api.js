import { randomUUID } from "node:crypto";
import { istDay, validDate } from "./crm-domain.js";
import { monthlyMeetings, meetingSummary } from "./meeting-plan.js";
import { holdState, planEndDate, serviceState } from "./service-period.js";
import { can } from "./access-policy.js";

const timeFormat = /^([01]\d|2[0-3]):[0-5]\d$/;
const key = (clientId, slot) => clientId + ":" + slot;
const linked = event => event && !(event.cancelled && event.syncStatus === "synced");
const startTime = m => Date.parse(m.date + "T" + m.time + ":00+05:30");
const endTime = m => startTime(m) + Number(m.duration) * 60000;
const editable = (c, today) => !holdState(c.status) && c.lifecycle !== "old" &&
  (!c.status || c.status === "Active") && (!planEndDate(c) || planEndDate(c) >= today);

export function createMeetings({rows, record, put, transaction, audit, fail, body, monitoring, calendar}) {
  const pending = new Set();

  // Regular client imports/edits must not silently erase or move a booking.
  function protectBookings(before, after) {
    if (after?.meetings != null && (!Array.isArray(after.meetings) ||
        after.meetings.some(m => !m || typeof m !== "object" || (m.time &&
          (!validDate(m.date) || typeof m.time !== "string" || !timeFormat.test(m.time) ||
           !Number.isInteger(m.duration) || m.duration < 5 || m.duration > 240)))))
      fail("Check the meeting dates, times and durations in this client record.");
    // Preserve complete bookings from an admin backup of a previously unknown client.
    if (!before) return;
    const proposed = after ? monthlyMeetings(after) : [];
    if (proposed.some((m,i) => m.time && !before.meetings?.[i]?.time))
      fail("Use Meetings to book times for this client.",409);
    for (const [slot, old] of (before.meetings || []).entries()) {
      const next = proposed[slot];
      if (!after) {
        if (linked(record("clientCalendar", key(before.id,slot))))
          fail("Remove this client's linked Google events before deleting the client.",409);
        continue;
      }
      if (!old?.time) continue;
      if (!next || old.time !== next.time || old.date !== next.date || old.duration !== next.duration ||
          old.bookedBy !== next.bookedBy)
        fail("Use Meetings to change or clear booked times before editing this plan.",409);
      if (next.status === "Pending" && old.status !== "Pending")
        checkSlot({id:old.bookedBy},before,slot,next);
    }
  }

  function schedule(u) {
    const today = istDay(Date.now());
    const events = new Map(rows("clientCalendar").filter(linked).map(e => [e.id,e]));
    return { today, clients: rows("clients").filter(c => monitoring.canSeeClient(u,c)).map(c => ({
      id:c.id, name:c.name, status:c.status || "Active", startDate:c.startDate, endDate:planEndDate(c),
      editable:editable(c,today), revision:c.revision || 0,
      meetings:monthlyMeetings(c).map((m,slot) => {
        const event = events.get(key(c.id,slot));
        const own = event?.ownerId === u.id;
        return {
          date:m.date, status:m.status, time:m.time || "", duration:m.duration || 30,
          ...(event && { google:own ? { connectionId:event.connectionId, syncStatus:event.syncStatus,
              cancelled:event.cancelled, googleUrl:event.googleUrl || "" } : { otherOwner:true } }),
        };
      }),
    })).sort((a,b) => a.name.localeCompare(b.name)) };
  }

  function checkSlot(u, c, slot, meeting) {
    const start = startTime(meeting), end = endTime(meeting);
    for (const other of rows("clients")) {
      if (other.lifecycle === "old" || (other.status && other.status !== "Active")) continue;
      for (const [i,m] of (other.meetings || []).entries()) {
        if (!m?.time || m.status !== "Pending" || (other.id === c.id && i === slot)) continue;
        if (other.id !== c.id && m.bookedBy !== u.id) continue;
        if (start < endTime(m) && startTime(m) < end)
          fail("This time overlaps another PDC meeting. Choose a different time.",409);
      }
    }
  }

  function change(u, b, action) {
    if (typeof b.clientId !== "string" || !Number.isInteger(b.slot)) fail("Select a client and meeting.");
    const c = record("clients",b.clientId);
    if (!c || !monitoring.canSeeClient(u,c)) fail("Client not found.",404);
    if ((c.revision || 0) !== b.revision) fail("Client changed. Refresh Meetings and try again.",409);
    const list = monthlyMeetings(c);
    const previous = list[b.slot], id = key(c.id,b.slot);
    if (!previous) fail("Select a meeting in this plan.");
    if (pending.has(id)) fail("This meeting is syncing. Try again shortly.",409);
    const saved = record("clientCalendar",id);
    const event = linked(saved) ? saved : null;
    if (event && event.ownerId !== u.id) fail("Only the calendar owner can edit this booking.",403);
    const today = istDay(Date.now());
    const available = editable(c,today);
    if (!available && !(action === "unlink" || (action === "retry" && event?.cancelled)))
      fail("Scheduling is closed for this plan.",409);
    if (action === "retry") {
      if (!event || event.syncStatus === "synced") fail("No Google changes need a retry.",409);
      return event;
    }
    let sync;
    if (action === "unlink") {
      if (!event) fail("No linked calendar event.");
      sync = {...event, cancelled:true};
    } else if (action === "clear") {
      if (previous.status !== "Pending" || !previous.time) fail("Choose a pending booking.");
      const { time, duration, bookedBy, ...planned } = previous;
      list[b.slot] = planned;
      if (event) sync = {...event, cancelled:true};
    } else {
      if (event?.cancelled) fail("Retry removing the old Google event before booking again.",409);
      if (!validDate(b.date) || serviceState(c,b.date) !== "active")
        fail("Choose a date within the active PDC plan.");
      if (typeof b.time !== "string" || !timeFormat.test(b.time) ||
          !Number.isInteger(b.duration) || b.duration < 5 || b.duration > 240)
        fail("Enter a time and a duration of 5–240 minutes.");
      if (!["Pending","Missed","Done"].includes(b.status)) fail("Choose a meeting status.");
      if (b.status !== "Pending" && b.date > today) fail("Future meetings must stay pending.");
      const m = { ...previous, date:b.date, time:b.time, duration:b.duration, status:b.status, bookedBy:u.id };
      if (m.status === "Pending") checkSlot(u,c,b.slot,m);
      list[b.slot] = m;
      const connectionId = b.connectionId || event?.connectionId;
      if (connectionId) {
        if (event && connectionId !== event.connectionId) fail("Remove the original Google event before switching calendars.",409);
        const connection = typeof connectionId === "string" && record("calendarConnections",connectionId);
        if (connection?.ownerId !== u.id || !connection?.calendarId) fail("Select your own writable Google calendar.",403);
        const start = new Date(startTime(m)).toISOString(), end = new Date(endTime(m)).toISOString();
        if (!event || event.start !== start || event.end !== end || event.syncStatus !== "synced")
          sync = { id, ownerId:u.id, clientId:c.id, connectionId, cancelled:false,
            eventId:event?.eventId || "pdc" + randomUUID().replaceAll("-",""),
            title:"PDC meeting " + (b.slot + 1) + " · " + c.name, start, end };
      }
    }
    if (action !== "unlink") {
      c.meetings = list;
      c.meetingDate = meetingSummary(c,today).nextDate || list.at(-1).date;
    }
    c.revision = (c.revision || 0) + 1;
    put("clients",c);
    if (sync) {
      sync.syncStatus = "pending";
      put("clientCalendar",sync);
    }
    audit(u,"client_meeting_" + action,id);
    return sync;
  }

  async function route(req,url,u,json) {
    if (!can(u,"meetings")) fail("Meetings access required.",403);
    if (url.pathname === "/api/meetings" && req.method === "GET") return json(schedule(u));
    const action = url.pathname.match(/^\/api\/meetings\/(save|clear|retry|unlink)$/)?.[1];
    if (!action || req.method !== "POST") fail("Invalid meeting operation.",405);
    const input = await body(req);
    const event = transaction(() => change(u,input,action));
    if (!event) return json({ok:true});
    // Commit the PDC change first. Network failures leave a retriable, stable Google event ID.
    pending.add(event.id);
    try {
      const {googleUrl} = await calendar.syncClientMeeting(u,event);
      event.googleUrl = googleUrl;
      event.syncStatus = "synced";
    } catch {
      event.syncStatus = "failed";
    } finally {
      pending.delete(event.id);
    }
    put("clientCalendar",event);
    audit(u,"client_calendar_" + event.syncStatus,event.id);
    json({ok:true,syncStatus:event.syncStatus});
  }
  return {route,protectBookings};
}
