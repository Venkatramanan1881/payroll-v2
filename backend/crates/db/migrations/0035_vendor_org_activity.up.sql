-- 0035 Vendor console: per-organisation activity for the operator's tiles. Counts and timestamps only,
-- no employee data, and app_vendor still gets no access to client tables (TSD §4.3, as 0011).
-- "Yesterday" and "today" are India dates (every organisation is Asia/Kolkata today).
CREATE FUNCTION app.org_activity() RETURNS TABLE (
  org_id            uuid,
  users_active      bigint,  -- sign-ins that work: admins and portal employees
  admins_invited    bigint,  -- admins who have not accepted their invitation yet
  devices           bigint,
  devices_online    bigint,
  punches_today     bigint,
  punches_7d        bigint,
  last_punch_at     timestamptz,
  present_yesterday bigint,  -- present or half day
  marked_yesterday  bigint   -- every day result for yesterday (present, absent, off, leave…)
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS
$$
  WITH d AS (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS today)
  SELECT o.id,
    (SELECT count(*) FROM app.users u WHERE u.org_id = o.id AND u.state = 'active'),
    (SELECT count(*) FROM app.users u WHERE u.org_id = o.id AND u.kind = 'admin' AND u.state = 'invited'),
    (SELECT count(*) FROM app.devices v WHERE v.org_id = o.id AND v.state = 'active'),
    (SELECT count(*) FROM app.devices v WHERE v.org_id = o.id AND v.state = 'active' AND v.is_online),
    (SELECT count(*) FROM app.raw_punches p WHERE p.org_id = o.id
        AND p.punched_at >= (d.today::timestamp AT TIME ZONE 'Asia/Kolkata')),
    (SELECT count(*) FROM app.raw_punches p WHERE p.org_id = o.id
        AND p.punched_at >= ((d.today - 6)::timestamp AT TIME ZONE 'Asia/Kolkata')),
    (SELECT max(p.punched_at) FROM app.raw_punches p WHERE p.org_id = o.id),
    (SELECT count(*) FROM app.day_results r WHERE r.org_id = o.id AND r.is_current
        AND r.work_date = d.today - 1 AND r.status IN ('present', 'half_day')),
    (SELECT count(*) FROM app.day_results r WHERE r.org_id = o.id AND r.is_current AND r.work_date = d.today - 1)
  FROM app.organisations o, d
$$;

REVOKE EXECUTE ON FUNCTION app.org_activity() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.org_activity() TO app_vendor;
