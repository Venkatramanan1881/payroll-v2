-- Daily review of attendance exceptions (replaces daily finalising and the per-day approve/reject decisions).
-- Each exception day gets one current outcome chosen by its reviewer (RV-01): informed or uninformed leave,
-- a permission, keep the late/early mark, half day, or accepted as it is. The day calculation applies it.
-- Days are no longer finalised one by one; only the monthly period lock before payroll closes them.
ALTER TYPE app.day_status ADD VALUE IF NOT EXISTS 'leave';

DROP TABLE app.exception_decisions;

CREATE TABLE app.day_reviews (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL,
  employee_id    uuid NOT NULL,
  work_date      date NOT NULL,
  outcome        text NOT NULL CHECK (outcome IN ('informed_leave', 'uninformed_leave', 'permission', 'mark', 'half_day', 'accepted')),
  note           text,
  reviewed_at    timestamptz NOT NULL DEFAULT now(),
  reviewed_by    uuid DEFAULT app.current_user_id(),
  superseded_at  timestamptz,
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, employee_id) REFERENCES app.employees (org_id, id)
);
CREATE UNIQUE INDEX day_reviews_current ON app.day_reviews (org_id, employee_id, work_date) WHERE superseded_at IS NULL;
CREATE INDEX day_reviews_date_idx ON app.day_reviews (org_id, work_date) WHERE superseded_at IS NULL;

SELECT app.enable_tenant_rls('app.day_reviews'::regclass);
GRANT SELECT, INSERT ON app.day_reviews TO app_api;
GRANT UPDATE (superseded_at) ON app.day_reviews TO app_api;
