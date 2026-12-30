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
    byId.set(id,{id,name,phone,owner,stage,createdAt});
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
