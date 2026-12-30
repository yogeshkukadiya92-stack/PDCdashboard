-- Production view on CFL PostgreSQL. No table grants or login secrets here.
CREATE OR REPLACE VIEW public.pdc_lp_feed WITH (security_barrier=true) AS
WITH s AS MATERIALIZED (
  SELECT leads,workshops,forms,attendance_sessions,integrations#>'{callflow,callRecords}' calls
  FROM public.app_state WHERE id=1
), w AS (
  SELECT x->>'id' wid,x FROM s,jsonb_array_elements(workshops)x
), ok AS (
  SELECT wid FROM w WHERE x->'tags'='["LP"]' AND upper(trim(x->>'tag'))='LP'
  GROUP BY wid HAVING count(*)=1
), r AS (
  SELECT payload->>'crmLeadId' lid,payload->>'workshopId' wid
  FROM public.cfl_registration_records WHERE payload->>'crmLeadId'<>''
), l AS (
  SELECT a->>'id' lid,a FROM s,jsonb_array_elements(leads)a
), refs AS (
  SELECT lower(trim(v)) ref,min(wid) wid,count(distinct wid) n FROM (
    SELECT wid,unnest(array[wid,x->>'name',x->>'title']) v FROM w
    UNION ALL SELECT f->>'workshopId',f->>'title' FROM s,jsonb_array_elements(forms)f
  ) z WHERE trim(v)<>'' GROUP BY 1
), stable AS (
  SELECT * FROM r UNION ALL
  SELECT lid,t->>'workshopId' FROM l CROSS JOIN s
  LEFT JOIN LATERAL jsonb_array_elements(attendance_sessions)t ON t->>'id'=a->>'attendanceSessionId'
  WHERE a->>'attendanceSessionId'<>''
), links AS (
  SELECT lid,bool_and(ok.wid IS NOT NULL) valid FROM stable LEFT JOIN ok USING(wid) GROUP BY lid
), hints AS (
  SELECT lid,lower(trim(v)) ref FROM l CROSS JOIN LATERAL (
    SELECT a->>'interest' v
    UNION ALL SELECT jsonb_array_elements_text(a->'workshopsAttended')
    UNION ALL SELECT substring(d FROM '(?i)^(?:Registration Link|Landing Page|Manual): (.+)$')
      FROM jsonb_array_elements_text(a->'sourceDetails')d
    UNION ALL SELECT substring(b->>'message' FROM '(?i)from Workshop Responses \((.+)\)\.')
      FROM jsonb_array_elements(a->'activities')b
  ) h WHERE trim(v)<>''
), matches AS (
  SELECT lid,bool_and(CASE WHEN n=1 THEN ok.wid IS NOT NULL ELSE valid IS TRUE END) accepted
  FROM hints LEFT JOIN refs USING(ref) LEFT JOIN ok USING(wid) LEFT JOIN links USING(lid) GROUP BY lid
), lp AS MATERIALIZED (
  SELECT lid,a FROM l LEFT JOIN links USING(lid) LEFT JOIN matches USING(lid)
  WHERE coalesce(valid,true) AND coalesce(accepted,true) AND (valid OR accepted)
    AND lid<>'' AND lid IN (SELECT lid FROM l GROUP BY lid HAVING count(*)=1)
), origins AS (
  SELECT lid,wid FROM stable
  UNION
  SELECT lid,wid FROM hints JOIN refs USING(ref) WHERE n=1
    AND NOT EXISTS (SELECT 1 FROM stable st WHERE st.lid=hints.lid)
), labels AS (
  SELECT lid,jsonb_agg(jsonb_build_object('id',wid,'name',
    coalesce(nullif(trim(x->>'name'),''),nullif(trim(x->>'title'),''),wid)) ORDER BY wid) workshops
  FROM origins JOIN ok USING(wid) JOIN w USING(wid)
  WHERE x->'tags'='["LP"]' AND upper(trim(x->>'tag'))='LP' GROUP BY lid
), events AS (
  SELECT c FROM s,jsonb_array_elements(calls)c UNION ALL SELECT payload FROM public.cfl_imported_calls
), scoped AS (
  SELECT c FROM events JOIN lp ON c->>'leadId'=lid
  WHERE (NOT(c?'tags') OR c->'tags'='["LP"]') AND (NOT(c?'tag') OR c->>'tag'='LP')
)
SELECT (SELECT jsonb_agg(jsonb_build_object('id',lid,'tags',jsonb_build_array('LP'),
  'name',a->>'name','phone',a->>'mobile','owner',a->>'assignedTo','stage',a->>'stage',
  'createdAt',a->>'createdAt','workshops',labels.workshops)) FROM lp LEFT JOIN labels USING(lid)) leads,
  (SELECT jsonb_agg(jsonb_build_object('id',jsonb_build_array(c->>'id',c->>'startedAt')::text,'event',c->>'eventUuid','leadId',c->>'leadId',
  'actor',c->>'salespersonName','actorId',c->>'salespersonId','startedAt',c->>'startedAt',
  'connected',c->'connected','duration',c->'durationSeconds','outcome',c->>'outcome')) FROM scoped) calls,
  jsonb_typeof(calls)='array' available FROM s;
REVOKE ALL ON public.pdc_lp_feed FROM PUBLIC;
