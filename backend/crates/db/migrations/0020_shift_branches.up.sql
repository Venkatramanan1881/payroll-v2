-- A shift usable at several branches: branch_ids, empty = every branch. Replaces branch_id (kept, now always NULL).
-- Arrays can't carry a foreign key, so the API checks each id is an active branch of the org.
ALTER TABLE app.shifts ADD COLUMN branch_ids uuid[] NOT NULL DEFAULT '{}';
UPDATE app.shifts SET branch_ids = ARRAY[branch_id], branch_id = NULL WHERE branch_id IS NOT NULL;
CREATE INDEX shifts_branch_ids ON app.shifts USING gin (branch_ids);
GRANT UPDATE (branch_ids) ON app.shifts TO app_api;
