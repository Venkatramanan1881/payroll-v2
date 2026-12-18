-- A designation can belong to one department, so the employee form offers only that department's
-- designations. Blank = the designation is used in every department (e.g. Manager).
ALTER TABLE app.designations ADD COLUMN department_id uuid;
ALTER TABLE app.designations
  ADD CONSTRAINT designations_department_fk FOREIGN KEY (org_id, department_id) REFERENCES app.departments (org_id, id);
CREATE INDEX designations_department_idx ON app.designations (department_id);
