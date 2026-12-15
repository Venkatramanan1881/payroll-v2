REVOKE UPDATE (branch_ids) ON app.break_templates FROM app_api;
DROP INDEX app.break_templates_branch_ids;
ALTER TABLE app.break_templates DROP COLUMN branch_ids;
