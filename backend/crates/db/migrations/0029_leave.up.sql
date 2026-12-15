-- 0029 Leave (BRD 9.8, C08): leave types set by HR, a ledger of credits and debits that gives every balance,
-- leave requests with one row per day, and their decisions. Approved leave feeds the day result (status 'leave').
-- Approval chain, sandwich rule and punches on leave days are attendance policy settings (LM-13, LM-16–20, LV-01).

CREATE TYPE app.leave_credit_method AS ENUM ('none', 'yearly_grant', 'monthly', 'quarterly', 'days_worked');  -- LM-02
CREATE TYPE app.leave_year_end AS ENUM ('lapse', 'carry_forward', 'encash', 'carry_then_encash');            -- LM-06
CREATE TYPE app.leave_joiner_rule AS ENUM ('prorated', 'full', 'none');                                     -- LM-04

CREATE TABLE app.leave_types (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                uuid NOT NULL REFERENCES app.organisations (id),
  code                  text NOT NULL CHECK (code ~ '^[A-Z0-9]{1,8}$'),
  name                  text NOT NULL CHECK (btrim(name) <> ''),
  paid                  boolean NOT NULL DEFAULT true,                                         -- LM-01
  half_day              boolean NOT NULL DEFAULT true,                                         -- LM-08
  credit_method         app.leave_credit_method NOT NULL DEFAULT 'monthly',                    -- LM-02
  credit_days           numeric(5,2) NOT NULL DEFAULT 0 CHECK (credit_days >= 0 AND credit_days <= 366),
  days_worked_per_credit integer CHECK (days_worked_per_credit BETWEEN 1 AND 366),             -- LM-02 earned by days worked
  credit_at_start       boolean NOT NULL DEFAULT false,                                        -- LM-03 (default end)
  joiner_rule           app.leave_joiner_rule NOT NULL DEFAULT 'prorated',                     -- LM-04 (pop-up default)
  max_balance           numeric(5,2) CHECK (max_balance >= 0),                                 -- LM-05, NULL = no cap
  year_end              app.leave_year_end NOT NULL DEFAULT 'lapse',                           -- LM-06
  carry_max             numeric(5,2) CHECK (carry_max >= 0),                                   -- NULL = all
  encash_max            numeric(5,2) CHECK (encash_max >= 0),                                  -- NULL = all
  encash_rate           numeric(4,2) NOT NULL DEFAULT 1 CHECK (encash_rate > 0 AND encash_rate <= 10),  -- × one day's pay
  negative_allowed      numeric(5,2) NOT NULL DEFAULT 0 CHECK (negative_allowed >= 0),         -- LM-07
  min_notice_days       integer NOT NULL DEFAULT 0 CHECK (min_notice_days BETWEEN 0 AND 365),  -- LM-09
  max_consecutive_days  integer CHECK (max_consecutive_days BETWEEN 1 AND 366),               -- LM-10, NULL = no cap
  back_date_days        integer CHECK (back_date_days BETWEEN 0 AND 366),                      -- LM-11, NULL = not allowed
  sandwich              boolean NOT NULL DEFAULT true,                                         -- LM-19 covered by the rule
  employee_type_ids     uuid[] NOT NULL DEFAULT '{}',                                          -- LM-01, empty = all
  category_ids          uuid[] NOT NULL DEFAULT '{}',
  after_probation       boolean NOT NULL DEFAULT false,
  state                 app.item_state NOT NULL DEFAULT 'active',
  row_version           integer NOT NULL DEFAULT 1,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  CHECK (credit_method <> 'days_worked' OR days_worked_per_credit IS NOT NULL),
  CHECK (paid OR credit_method = 'none')
);
CREATE UNIQUE INDEX leave_types_code_uq ON app.leave_types (org_id, code);
CREATE UNIQUE INDEX leave_types_name_uq ON app.leave_types (org_id, lower(name));

-- Mid-period joiners (LM-04): what HR chose on the Add employee pop-up for the joining month and year.
CREATE TABLE app.leave_joiner_choices (
  org_id       uuid NOT NULL,
  employee_id  uuid NOT NULL,
  month_rule   app.leave_joiner_rule NOT NULL,
  year_rule    app.leave_joiner_rule NOT NULL,
  decided_by   uuid DEFAULT app.current_user_id(),
  decided_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, employee_id),
  FOREIGN KEY (org_id, employee_id) REFERENCES app.employees (org_id, id)
);

CREATE TYPE app.leave_state AS ENUM ('pending', 'escalated', 'approved', 'rejected', 'auto_rejected', 'withdrawn', 'cancelled');

CREATE TABLE app.leave_requests (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL,
  employee_id    uuid NOT NULL,
  leave_type_id  uuid NOT NULL,
  from_date      date NOT NULL,
  to_date        date NOT NULL,
  first_day      text NOT NULL DEFAULT 'full' CHECK (first_day IN ('full', 'first_half', 'second_half')),
  last_day       text NOT NULL DEFAULT 'full' CHECK (last_day IN ('full', 'first_half')),
  days           numeric(6,2) NOT NULL CHECK (days >= 0),           -- debited from the balance
  reason         text NOT NULL CHECK (btrim(reason) <> ''),
  raised_by      uuid NOT NULL DEFAULT app.current_user_id(),
  on_behalf      boolean NOT NULL DEFAULT false,
  source         text NOT NULL DEFAULT 'request' CHECK (source IN ('request', 'daily_review')),
  levels         smallint NOT NULL DEFAULT 1 CHECK (levels IN (1, 2)),   -- LM-13
  current_level  smallint NOT NULL DEFAULT 1 CHECK (current_level BETWEEN 1 AND levels),
  state          app.leave_state NOT NULL DEFAULT 'pending',
  escalated_at   timestamptz,
  cancelled_by   uuid,
  cancelled_at   timestamptz,
  cancel_reason  text,
  row_version    integer NOT NULL DEFAULT 1,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, employee_id) REFERENCES app.employees (org_id, id),
  FOREIGN KEY (org_id, leave_type_id) REFERENCES app.leave_types (org_id, id),
  CHECK (to_date >= from_date),
  CHECK (from_date = to_date OR first_day <> 'first_half'),
  CHECK (from_date < to_date OR last_day = 'full'),
  CHECK (state <> 'cancelled' OR (cancelled_at IS NOT NULL AND btrim(coalesce(cancel_reason, '')) <> ''))
);
CREATE INDEX leave_requests_open_idx ON app.leave_requests (org_id, state, created_at) WHERE state IN ('pending', 'escalated');
CREATE INDEX leave_requests_employee_idx ON app.leave_requests (org_id, employee_id, from_date);

-- One row per calendar day of a request: the part of the day taken and whether it counts against the balance.
-- kind: leave = a working day on leave; off = a weekly off or holiday inside the leave, not counted;
-- sandwich = an off day counted by the sandwich rule (LM-16–20).
CREATE TABLE app.leave_request_days (
  org_id      uuid NOT NULL,
  request_id  uuid NOT NULL,
  employee_id uuid NOT NULL,
  work_date   date NOT NULL,
  portion     text NOT NULL CHECK (portion IN ('full', 'first_half', 'second_half')),
  kind        text NOT NULL CHECK (kind IN ('leave', 'off', 'sandwich')),
  counted     numeric(3,1) NOT NULL CHECK (counted IN (0, 0.5, 1)),
  paid        boolean NOT NULL,
  PRIMARY KEY (request_id, work_date),
  FOREIGN KEY (org_id, request_id) REFERENCES app.leave_requests (org_id, id)
);
CREATE INDEX leave_request_days_date_idx ON app.leave_request_days (org_id, employee_id, work_date);

CREATE TABLE app.leave_decisions (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id      uuid NOT NULL,
  request_id  uuid NOT NULL,
  level       smallint NOT NULL CHECK (level IN (1, 2)),
  action      app.decision_action NOT NULL,
  actor_id    uuid,                         -- NULL = system (LM-13 no action)
  reason      text,
  decided_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, request_id) REFERENCES app.leave_requests (org_id, id),
  CHECK (action NOT IN ('approve', 'reject') OR actor_id IS NOT NULL),
  CHECK (action <> 'reject' OR btrim(coalesce(reason, '')) <> '')
);
CREATE INDEX leave_decisions_request_idx ON app.leave_decisions (request_id);
CREATE TRIGGER leave_decisions_immutable BEFORE UPDATE OR DELETE ON app.leave_decisions
  FOR EACH ROW EXECUTE FUNCTION app.reject_change();

-- The ledger: every credit and debit, insert-only; a balance is the sum for an employee, type and leave year.
-- period = the accrual period start (accrual, grant) or the leave year start (year-end entries), so a job that
-- runs twice never credits twice.
CREATE TYPE app.leave_entry_kind AS ENUM ('opening', 'grant', 'accrual', 'joiner', 'debit', 'reversal', 'adjustment',
                                          'carry_in', 'carry_out', 'lapse', 'encash');
CREATE TABLE app.leave_ledger (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        uuid NOT NULL,
  employee_id   uuid NOT NULL,
  leave_type_id uuid NOT NULL,
  leave_year    date NOT NULL,                 -- first day of the leave year (OR-01)
  kind          app.leave_entry_kind NOT NULL,
  days          numeric(6,2) NOT NULL,         -- + credit, − debit
  period        date,
  request_id    uuid,
  encash_rate   numeric(4,2),                  -- encash entries: × one day's pay, for payroll
  note          text,
  created_by    uuid DEFAULT app.current_user_id(),
  created_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, employee_id) REFERENCES app.employees (org_id, id),
  FOREIGN KEY (org_id, leave_type_id) REFERENCES app.leave_types (org_id, id),
  FOREIGN KEY (org_id, request_id) REFERENCES app.leave_requests (org_id, id),
  CHECK (kind NOT IN ('debit', 'reversal') OR request_id IS NOT NULL),
  CHECK (kind NOT IN ('adjustment', 'opening') OR btrim(coalesce(note, '')) <> '')
);
CREATE INDEX leave_ledger_balance_idx ON app.leave_ledger (org_id, employee_id, leave_type_id, leave_year);
CREATE UNIQUE INDEX leave_ledger_period_uq ON app.leave_ledger (employee_id, leave_type_id, kind, period)
  WHERE kind IN ('grant', 'accrual', 'joiner', 'carry_in', 'carry_out', 'lapse', 'encash');
CREATE TRIGGER leave_ledger_immutable BEFORE UPDATE OR DELETE ON app.leave_ledger
  FOR EACH ROW EXECUTE FUNCTION app.reject_change();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['leave_types', 'leave_joiner_choices', 'leave_requests', 'leave_request_days', 'leave_decisions', 'leave_ledger'] LOOP
    PERFORM app.enable_tenant_rls(format('app.%I', t)::regclass);
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO app_api', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['leave_types', 'leave_requests'] LOOP
    PERFORM app.add_updated_at_trigger(format('app.%I', t)::regclass);
  END LOOP;
END $$;
GRANT UPDATE ON app.leave_types TO app_api;
GRANT UPDATE (month_rule, year_rule, decided_by, decided_at) ON app.leave_joiner_choices TO app_api;
GRANT UPDATE (state, current_level, escalated_at, cancelled_by, cancelled_at, cancel_reason, row_version, updated_at)
  ON app.leave_requests TO app_api;
GRANT DELETE ON app.leave_request_days TO app_api;
GRANT USAGE ON SEQUENCE app.leave_decisions_id_seq, app.leave_ledger_id_seq TO app_api;

INSERT INTO app.permissions (code, description, is_fixed) VALUES
  ('leave.request', 'Apply for, withdraw or cancel own leave', false),
  ('leave.approve', 'Decide leave requests; see team balances', false),
  ('leave.manage',  'Leave types, balance adjustments, leave on someone''s behalf, cancel approved leave', false);

WITH grants (builtin_key, code) AS (
  VALUES ('org_admin', 'leave.approve'), ('org_admin', 'leave.manage'),
         ('hr_manager', 'leave.approve'), ('hr_manager', 'leave.manage'),
         ('manager', 'leave.approve'), ('manager', 'leave.request'),
         ('employee', 'leave.request')
)
INSERT INTO app.role_permissions (org_id, role_id, permission_code)
SELECT r.org_id, r.id, g.code
FROM app.roles r JOIN grants g ON g.builtin_key = r.builtin_key
ON CONFLICT DO NOTHING;
