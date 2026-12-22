-- 0039 Vendor audit (US-VC-01, US-VC-02; BRD v0.18 VC-R13, VC-R14, TB-01 exception).
-- 1. The vendor reads every organisation's audit log, read-only. app_vendor still gets no other client table.
-- 2. A vendor log of the vendor's own actions (plans, organisations, searches of the audit log).

-- 1. Cross-organisation read of the audit log for vendor staff only.
GRANT SELECT ON app.audit_log TO app_vendor;
CREATE POLICY vendor_read ON app.audit_log FOR SELECT TO app_vendor USING (true);

-- Names of the organisation users who appear as actors. Names and kind only: no other user data.
CREATE FUNCTION app.audit_actor_names(p_ids uuid[]) RETURNS TABLE (id uuid, display_name text, kind text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS
$$ SELECT u.id, u.display_name, u.kind::text FROM app.users u WHERE u.id = ANY (p_ids) $$;

REVOKE EXECUTE ON FUNCTION app.audit_actor_names(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.audit_actor_names(uuid[]) TO app_vendor;

-- 2. Vendor log. Append-only, like audit_log. Never holds passwords, codes, tokens or secrets.
CREATE TABLE app.vendor_audit_log (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at    timestamptz NOT NULL DEFAULT now(),
  vendor_user_id uuid NOT NULL REFERENCES app.vendor_users (id),
  action         text NOT NULL CHECK (btrim(action) <> ''),  -- plan.create, org.suspend, audit.search, ...
  target_type    text NOT NULL,                               -- plan, organisation, audit_log
  target_id      uuid,
  org_id         uuid REFERENCES app.organisations (id),      -- the organisation concerned, if any
  old_values     jsonb,
  new_values     jsonb,
  reason         text,
  correlation_id uuid
);
CREATE INDEX vendor_audit_log_time_idx ON app.vendor_audit_log (occurred_at);
CREATE INDEX vendor_audit_log_org_idx  ON app.vendor_audit_log (org_id, occurred_at);

CREATE TRIGGER vendor_audit_log_no_update_delete BEFORE UPDATE OR DELETE ON app.vendor_audit_log
  FOR EACH ROW EXECUTE FUNCTION app.reject_change();
CREATE TRIGGER vendor_audit_log_no_truncate BEFORE TRUNCATE ON app.vendor_audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION app.reject_change();

-- Vendor staff only; client roles get no grant and no policy, so they never see it (AC-VC-02.7).
ALTER TABLE app.vendor_audit_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY vendor_only ON app.vendor_audit_log TO app_vendor USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON app.vendor_audit_log TO app_vendor;
