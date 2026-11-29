UPDATE app.shifts SET branch_id = branch_ids[1] WHERE cardinality(branch_ids) > 0;
DROP INDEX app.shifts_branch_ids;
ALTER TABLE app.shifts DROP COLUMN branch_ids;
