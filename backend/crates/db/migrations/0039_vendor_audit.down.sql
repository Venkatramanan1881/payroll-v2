DROP TABLE app.vendor_audit_log;
DROP FUNCTION app.audit_actor_names(uuid[]);
DROP POLICY vendor_read ON app.audit_log;
REVOKE SELECT ON app.audit_log FROM app_vendor;
