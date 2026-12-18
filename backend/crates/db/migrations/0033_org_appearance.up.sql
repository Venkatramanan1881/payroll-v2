-- Appearance for the whole organisation: light or dark, and the colour theme. Set by an admin with
-- org.settings.edit in Settings -> Appearance; every admin and employee of the organisation gets it.
CREATE TABLE app.org_appearance (
  org_id      uuid PRIMARY KEY REFERENCES app.organisations (id),
  mode        text NOT NULL DEFAULT 'dark' CHECK (mode IN ('light', 'dark')),
  palette     text NOT NULL DEFAULT 'mono' CHECK (palette IN ('mono', 'violet', 'blue', 'indigo', 'teal', 'green', 'orange', 'rose')),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid DEFAULT app.current_user_id()
);

SELECT app.enable_tenant_rls('app.org_appearance'::regclass);
GRANT SELECT, INSERT, UPDATE ON app.org_appearance TO app_api;
