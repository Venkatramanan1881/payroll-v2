-- 0018 Named breaks (BK-09): reusable break templates attached to shift versions.
-- A template's rule (paid, minutes, window) is fixed once saved, so recalculating an old day gives the same
-- answer; to change a rule, make a new template and attach it in a new shift version. Only the name and
-- the state change.
CREATE TABLE app.break_templates (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES app.organisations (id),
  code         text NOT NULL CHECK (btrim(code) <> ''),
  name         text NOT NULL CHECK (btrim(name) <> ''),
  paid         boolean NOT NULL DEFAULT false,                          -- BK-02
  minutes      integer NOT NULL CHECK (minutes BETWEEN 1 AND 480),     -- BK-03
  window_start time,                                                   -- BK-04; both or neither
  window_end   time,
  state        app.item_state NOT NULL DEFAULT 'active',
  row_version  integer NOT NULL DEFAULT 1,
  created_at   timestamptz NOT NULL DEFAULT now(),
  created_by   uuid DEFAULT app.current_user_id(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  CHECK ((window_start IS NULL) = (window_end IS NULL)),
  CHECK (window_start IS NULL OR window_start <> window_end)
);
CREATE UNIQUE INDEX break_templates_code_uq ON app.break_templates (org_id, lower(code));

-- The named breaks of one shift version (versions are never edited, so neither are these rows).
CREATE TABLE app.shift_version_breaks (
  org_id            uuid NOT NULL,
  shift_version_id  uuid NOT NULL,
  break_template_id uuid NOT NULL,
  PRIMARY KEY (shift_version_id, break_template_id),
  FOREIGN KEY (org_id, shift_version_id)  REFERENCES app.shift_versions (org_id, id),
  FOREIGN KEY (org_id, break_template_id) REFERENCES app.break_templates (org_id, id)
);

SELECT app.enable_tenant_rls('app.break_templates');
SELECT app.enable_tenant_rls('app.shift_version_breaks');
SELECT app.add_updated_at_trigger('app.break_templates');
GRANT SELECT, INSERT ON app.break_templates, app.shift_version_breaks TO app_api;
GRANT UPDATE (name, state, row_version, updated_at) ON app.break_templates TO app_api;
