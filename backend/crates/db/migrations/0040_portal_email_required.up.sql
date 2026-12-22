-- 0040 Portal access needs an email (US-EM-23, BR-EM-34, decided 22 December 2026).
-- Refused on every path (employee page, bulk grant, bulk upload, own contact edit):
--   * granting portal access to an employee whose email is blank;
--   * blanking the email of an employee who has portal access.
-- Employees who already had access without an email keep it (flagged for HR); only these two changes are refused.

CREATE FUNCTION app.portal_email_required() RETURNS trigger
LANGUAGE plpgsql AS
$$ BEGIN
  RAISE EXCEPTION 'portal access needs an email'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'employees_portal_email_required';
END $$;

CREATE TRIGGER employees_portal_email_required BEFORE UPDATE ON app.employees
  FOR EACH ROW
  WHEN (NEW.portal_access = 'employee_portal' AND coalesce(btrim(NEW.email), '') = ''
        AND (OLD.portal_access IS DISTINCT FROM 'employee_portal' OR coalesce(btrim(OLD.email), '') <> ''))
  EXECUTE FUNCTION app.portal_email_required();
