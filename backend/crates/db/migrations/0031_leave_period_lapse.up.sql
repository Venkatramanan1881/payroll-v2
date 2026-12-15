-- LM-06a: a monthly or quarterly credit that must be used in its own period. It is credited on the period's first day,
-- and whatever is unused lapses on its last day (a 'lapse' ledger entry whose period is that last day).
ALTER TABLE app.leave_types ADD COLUMN lapse_each_period boolean NOT NULL DEFAULT false;
ALTER TABLE app.leave_types ADD CONSTRAINT leave_types_lapse_each_period_ck
  CHECK (NOT lapse_each_period OR (credit_method IN ('monthly', 'quarterly') AND credit_at_start AND year_end = 'lapse'));
