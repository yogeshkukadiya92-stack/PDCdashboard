import {Pool} from "pg";

let pool;
export async function readLP() {
  pool ??= new Pool({
    connectionString: process.env.CFL_LP_DATABASE_URL, max: 2,
    connectionTimeoutMillis: 5000, query_timeout: 28000, idleTimeoutMillis: 30000,
  });
  const {rows:[{ready,activity}]} = await pool.query("SELECT to_regclass('public.pdc_lp_queues') IS NOT NULL AS ready, to_regclass('public.pdc_lp_activity') IS NOT NULL AS activity");
  const {rows:[feed]} = await pool.query(activity
    ? "SELECT leads,calls,available FROM public.pdc_lp_activity"
    : ready
    ? "SELECT leads,calls,available FROM public.pdc_lp_queues"
    : "SELECT leads,calls,available FROM public.pdc_lp_feed");
  if (!feed) throw new Error("Missing CFL state");
  return lpDataset(feed);
}

export function lpDataset({leads, calls, available}) {
  const byId = new Map(), events = new Set(), log = new Map();
  for (const l of leads ?? []) {
    if (!l.id || !Array.isArray(l.tags) || !l.tags.length ||
        !l.tags.every(t => typeof t === "string" && t.trim().toUpperCase() === "LP")) continue;
    const {id,name,phone,owner,stage,createdAt} = l;
    const workshops=(l.workshops || []).filter(w=>w?.id && w.name).map(({id,name})=>({id,name}));
    byId.set(id,{id,name,phone,owner,stage,createdAt,workshops,retryResetAt:Number.isSafeInteger(l.retryResetAt) ? l.retryResetAt : null,doNotCall:l.doNotCall===true,
      reminders:Array.isArray(l.reminders) ? l.reminders.filter(t=>typeof t==="string" && Number.isFinite(Date.parse(t))).sort((a,b)=>Date.parse(a)-Date.parse(b)) : null});
  }
  for (const c of calls ?? []) {
    if (!byId.has(c.leadId) || !Number.isFinite(Date.parse(c.startedAt))) continue;
    if (c.event && events.has(c.event)) continue;
    if (c.event) events.add(c.event);
    if (!c.id && !c.event) continue;
    const key = c.id ? JSON.stringify([c.actorId,c.id]) : c.event;
    const {leadId,actor,startedAt,outcome} = c;
    const connected = c.connected === true;
    log.set(key,{leadId,actor,startedAt,outcome,connected,direction:c.direction,
      duration: connected && Number.isFinite(c.duration) ? Math.max(0,c.duration) : 0});
  }
  return {leads:[...byId.values()],calls:available ? [...log.values()] : null};
}

// Keep external records out of the writable PDC tables and local account roster.
export function lpReports(feed) {
  if (!feed.calls) throw new Error("Missing call history");
  const people = new Map();
  function person(name) {
    const display = name?.trim() || "Unassigned";
    const id = "lp:" + display.toLowerCase();
    people.set(id,{id,name:display,role:"salesperson",active:true});
    return id;
  }
  const stages = {"New Leads":"New",Contacted:"Connected",Qualified:"Interested",Proposal:"Proposal Sent",Won:"Purchased",Lost:"Not Interested"};
  const groups=new Map();
  const leads = feed.leads.map(l=>{
    const workshops=l.workshops || [];
    const serviceId="lp:"+JSON.stringify(workshops.map(w=>w.id).sort());
    const service=workshops.map(w=>w.name).join(" + ") || "LP · Workshop unavailable";
    groups.set(serviceId,{id:serviceId,name:service});
    return {
    id:l.id, name:l.name || "Unnamed lead",phone:l.phone || "",assignedTo:person(l.owner),
    reminders:l.reminders,doNotCall:l.doNotCall,
    createdAt:l.createdAt,stage:stages[l.stage] || l.stage || "New",source:"CFL",service,serviceId
    };
  });
  const calls = feed.calls.map(c=>({
    actorId:person(c.actor),actorName:c.actor || "Unassigned",leadId:c.leadId,
    direction:c.direction,createdAt:c.startedAt,durationSeconds:c.duration,notes:c.outcome || "",
    outcome:c.connected ? "Connected" : ({"NO_ANSWER":"No Answer","SWITCHED_OFF":"Switched Off","WRONG_NUMBER":"Invalid Number"}[c.outcome] || "Not connected")
  }));
  const connected=new Map();
  const phone=new Map(leads.map(l=>[l.id,String(l.phone).replace(/\D/g,"").replace(/^91(?=\d{10}$)/,"")||l.id]));
  // Explicit device outcomes can close a ringing streak without adding a CRM call.
  const reset=new Map();
  for (const l of feed.leads) {
    const key=phone.get(l.id);
    if (l.retryResetAt) reset.set(key,Math.max(reset.get(key) || 0,l.retryResetAt));
  }
  const streak=new Map();
  for (const c of [...calls].sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt))) {
    const key=phone.get(c.leadId), at=Date.parse(c.createdAt);
    if (c.outcome==="Connected") connected.set(key,at);
    else if (c.direction==="INCOMING" || c.notes==="MISSED") continue;
    else if (["NO_ANSWER","NOT_CONNECTED","NOT_CONTACTED","RINGING"].includes(c.notes.toUpperCase())) {
      if (at <= (reset.get(key) || 0)) continue;
      streak.set(key,{first:streak.get(key)?.first ?? at,last:at});
      continue;
    }
    streak.delete(key);
  }
  for(const l of leads) {
    const key=phone.get(l.id);
    l.reminders=l.reminders?.filter(t=>Date.parse(t)>(connected.get(key) ?? -Infinity)) ?? null;
    l.followUpAt=l.reminders?.[0];
    if (!l.doNotCall && !["Purchased","Not Interested"].includes(l.stage)) l.ringing=streak.get(key);
  }
  return {leads,calls,users:[...people.values()],services:[...groups.values()].sort((a,b)=>a.name.localeCompare(b.name)),sales:[],activities:[],lp:true};
}
