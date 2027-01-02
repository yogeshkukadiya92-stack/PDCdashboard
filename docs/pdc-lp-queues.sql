-- Run as the owner of the existing feed in the CFL database.
BEGIN;
CREATE OR REPLACE VIEW public.pdc_lp_queues AS
WITH source AS (
  SELECT item->>'id' AS id, item
  FROM public.app_state, LATERAL jsonb_array_elements(leads) item WHERE app_state.id=1
)
SELECT (
  SELECT coalesce(jsonb_agg(CASE WHEN s.id IS NULL THEN l ELSE
    l || jsonb_build_object('doNotCall',s.item->'doNotCall','reminders',
      coalesce((SELECT jsonb_agg(f->>'dueAt')
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(s.item->'followUps')='array'
          THEN s.item->'followUps' ELSE '[]'::jsonb END) f
        WHERE coalesce(f->>'completed','false')='false' AND nullif(f->>'dueAt','') IS NOT NULL),
        CASE WHEN nullif(s.item->>'nextFollowUp','') IS NOT NULL
          THEN jsonb_build_array(s.item->>'nextFollowUp') ELSE '[]'::jsonb END))
    END ORDER BY ord),'[]'::jsonb)
  FROM jsonb_array_elements(feed.leads::jsonb) WITH ORDINALITY AS existing(l,ord)
  LEFT JOIN source s ON s.id=l->>'id'
) AS leads, (
  SELECT jsonb_agg(CASE
    WHEN upper(c->>'outcome')='MISSED' THEN c||jsonb_build_object('direction','INCOMING')
    WHEN upper(c->>'outcome') IN ('NOT CONNECTED','NO ANSWER','NOT CONTACTED','')
      AND c->>'connected'='false' THEN c||jsonb_build_object('direction','OUTGOING','outcome',
        coalesce(nullif(replace(upper(c->>'outcome'),' ','_'),''),'NOT_CONNECTED'))
    ELSE c END ORDER BY n)
  FROM jsonb_array_elements(feed.calls) WITH ORDINALITY e(c,n)
) AS calls, feed.available
FROM public.pdc_lp_feed feed;
DO $$
DECLARE reader record;
BEGIN
  FOR reader IN SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema='public' AND table_name='pdc_lp_feed' AND privilege_type='SELECT' AND grantee <> 'PUBLIC'
  LOOP
    EXECUTE format('GRANT SELECT ON public.pdc_lp_queues TO %I',reader.grantee);
  END LOOP;
END $$;
COMMIT;
