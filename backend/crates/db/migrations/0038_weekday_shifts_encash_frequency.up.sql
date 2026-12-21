-- Roster "Mon–Sun" view: a job version may give a shift per weekday (Monday first), used when the day has no
-- roster entry; an empty weekday falls back to the default shift.
ALTER TABLE app.employee_job_versions ADD COLUMN weekday_shift_ids uuid[]
  CHECK (weekday_shift_ids IS NULL OR cardinality(weekday_shift_ids) = 7);

-- The shift a job version gives on a date without a roster entry.
CREATE FUNCTION app.job_shift(weekday_ids uuid[], default_id uuid, d date) RETURNS uuid
  LANGUAGE sql IMMUTABLE AS $$ SELECT coalesce(weekday_ids[extract(isodow FROM d)::int], default_id) $$;
GRANT EXECUTE ON FUNCTION app.job_shift(uuid[], uuid, date) TO app_api, app_outbox, app_vendor;

-- LM-06b: a leave type whose year end is "encash" can instead pay out what is left every week, month or quarter.
ALTER TABLE app.leave_types ADD COLUMN encash_frequency text NOT NULL DEFAULT 'yearly'
  CHECK (encash_frequency IN ('weekly', 'monthly', 'quarterly', 'yearly'));
