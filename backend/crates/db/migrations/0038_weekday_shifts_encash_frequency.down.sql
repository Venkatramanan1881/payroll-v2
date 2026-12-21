ALTER TABLE app.leave_types DROP COLUMN encash_frequency;
DROP FUNCTION app.job_shift(uuid[], uuid, date);
ALTER TABLE app.employee_job_versions DROP COLUMN weekday_shift_ids;
