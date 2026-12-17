-- Flagged days decided by the approver (usually HR): the reason comes preselected from the day (late arrival,
-- early check-out, missed punch, ...), the approver approves or rejects it and may change the reason. Approved
-- late arrival or early check-out excuses that mark on the day. One current decision per employee-date.
CREATE TABLE app.exception_decisions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL,
  employee_id    uuid NOT NULL,
  work_date      date NOT NULL,
  category       text NOT NULL CHECK (category IN ('late_arrival', 'early_check_out', 'missed_punch', 'worked_off_day',
                                                    'outside_geo_fence', 'early_arrival', 'other')),
  decision       text NOT NULL CHECK (decision IN ('approved', 'rejected')),
  reason         text,
  decided_at     timestamptz NOT NULL DEFAULT now(),
  decided_by     uuid DEFAULT app.current_user_id(),
  superseded_at  timestamptz,
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, employee_id) REFERENCES app.employees (org_id, id)
);
CREATE UNIQUE INDEX exception_decisions_current ON app.exception_decisions (org_id, employee_id, work_date) WHERE superseded_at IS NULL;

SELECT app.enable_tenant_rls('app.exception_decisions'::regclass);
GRANT SELECT, INSERT ON app.exception_decisions TO app_api;
GRANT UPDATE (superseded_at) ON app.exception_decisions TO app_api;
