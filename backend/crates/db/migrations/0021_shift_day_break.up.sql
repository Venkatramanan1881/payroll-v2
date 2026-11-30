-- A fixed or flexible shift's own full-day break: {break_kind none|fixed|flexible, break_minutes, break_start, break_end},
-- like a half-day session's break. Checked in core (ShiftTimes::check). NULL = named breaks or the policy set's break.
ALTER TABLE app.shift_versions ADD COLUMN day_break jsonb;
ALTER TABLE app.shift_versions ADD CONSTRAINT shift_versions_day_break_object
  CHECK (day_break IS NULL OR jsonb_typeof(day_break) = 'object');
