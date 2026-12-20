-- 0036 Daily backups: organisation admins may download their organisation's backup zips (api backups.rs).
INSERT INTO app.permissions (code, description, is_fixed) VALUES
  ('org.backup.download', 'Download the organisation''s daily data backups', false);

INSERT INTO app.role_permissions (org_id, role_id, permission_code)
SELECT r.org_id, r.id, 'org.backup.download'
FROM app.roles r WHERE r.builtin_key = 'org_admin'
ON CONFLICT DO NOTHING;
