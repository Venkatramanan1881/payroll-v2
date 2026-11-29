-- Half-day sessions on a shift version: [session 1, session 2], each {start, end, break_kind none|fixed|flexible,
-- break_minutes, break_start, break_end}. Checked in core (ShiftTimes::check). NULL = the half_day_point split.
ALTER TABLE app.shift_versions ADD COLUMN half_sessions jsonb;
ALTER TABLE app.shift_versions ADD CONSTRAINT shift_versions_half_sessions_pair
  CHECK (half_sessions IS NULL OR (jsonb_typeof(half_sessions) = 'array' AND jsonb_array_length(half_sessions) = 2));
