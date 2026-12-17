-- 0023 A break template can belong to some branches: branch_ids, empty = every branch (like shifts, 0020).
-- Whether breaks are set for the whole organisation or per branch is the OR setting break_scope.
ALTER TABLE app.break_templates ADD COLUMN branch_ids uuid[] NOT NULL DEFAULT '{}';
CREATE INDEX break_templates_branch_ids ON app.break_templates USING gin (branch_ids);
GRANT UPDATE (branch_ids) ON app.break_templates TO app_api;
