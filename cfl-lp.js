import {Pool} from "pg";

let pool;
export async function readLP() {
  pool ??= new Pool({
    connectionString: process.env.CFL_LP_DATABASE_URL, max: 2,
    connectionTimeoutMillis: 5000, query_timeout: 28000, idleTimeoutMillis: 30000,
  });
  const {rows:[feed]} = await pool.query("SELECT leads,calls,available FROM public.pdc_lp_feed");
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
    byId.set(id,{id,name,phone,owner,stage,createdAt,workshops});
  }
  for (const c of calls ?? []) {
    if (!byId.has(c.leadId) || !Number.isFinite(Date.parse(c.startedAt))) continue;
    if (c.event && events.has(c.event)) continue;
    if (c.event) events.add(c.event);
    if (!c.id && !c.event) continue;
    const key = c.id ? JSON.stringify([c.actorId,c.id]) : c.event;
    const {leadId,actor,startedAt,outcome} = c;
    const connected = c.connected === true;
    log.set(key,{leadId,actor,startedAt,outcome,connected,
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
    createdAt:l.createdAt,stage:stages[l.stage] || l.stage || "New",source:"CFL",service,serviceId
    };
  });
  const calls = feed.calls.map(c=>({
    actorId:person(c.actor),actorName:c.actor || "Unassigned",leadId:c.leadId,
    createdAt:c.startedAt,durationSeconds:c.duration,notes:c.outcome || "",
    outcome:c.connected ? "Connected" : ({"NO_ANSWER":"No Answer","SWITCHED_OFF":"Switched Off","WRONG_NUMBER":"Invalid Number"}[c.outcome] || "Not connected")
  }));
  return {leads,calls,users:[...people.values()],services:[...groups.values()].sort((a,b)=>a.name.localeCompare(b.name)),sales:[],activities:[],lp:true};
}
