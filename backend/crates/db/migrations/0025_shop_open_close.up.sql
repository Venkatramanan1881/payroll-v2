-- Shop opened / Shop closed (branch open and close). Chosen users close a branch for the day: everyone still
-- checked in there is checked out at the closing time, app and web check-ins are refused until it is opened
-- again (or the next day), and later device punches are kept but not counted. Exempt designations (security)
-- and policy sets with SC-01 off are skipped. An insert-only log: who opened or closed, and when.
CREATE TABLE app.shop_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL,
  branch_id   uuid NOT NULL,
  work_date   date NOT NULL,                        -- the branch's local date
  kind        text NOT NULL CHECK (kind IN ('opened', 'closed')),
  at          timestamptz NOT NULL DEFAULT now(),
  by_user     uuid DEFAULT app.current_user_id(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, branch_id) REFERENCES app.branches (org_id, id)
);
CREATE INDEX shop_events_branch_day ON app.shop_events (org_id, branch_id, work_date, at);

SELECT app.enable_tenant_rls('app.shop_events'::regclass);
GRANT SELECT, INSERT ON app.shop_events TO app_api;

INSERT INTO app.permissions (code, description, is_fixed) VALUES
  ('attendance.shop.manage', 'Open and close a branch for the day (Shop opened / Shop closed)', false);

INSERT INTO app.role_permissions (org_id, role_id, permission_code)
SELECT r.org_id, r.id, 'attendance.shop.manage' FROM app.roles r WHERE r.builtin_key IN ('org_admin', 'hr_manager', 'manager')
ON CONFLICT DO NOTHING;
