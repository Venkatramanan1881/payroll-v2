-- Days on leave go back to absent; the 'leave' day status itself stays (added in 0026).
UPDATE app.day_results SET status = 'absent' WHERE status = 'leave' AND detail->'leave'->>'request_id' IS NOT NULL;
DELETE FROM app.role_permissions WHERE permission_code IN ('leave.request', 'leave.approve', 'leave.manage');
DELETE FROM app.permissions WHERE code IN ('leave.request', 'leave.approve', 'leave.manage');
DROP TABLE app.leave_ledger;
DROP TYPE app.leave_entry_kind;
DROP TABLE app.leave_decisions;
DROP TABLE app.leave_request_days;
DROP TABLE app.leave_requests;
DROP TYPE app.leave_state;
DROP TABLE app.leave_joiner_choices;
DROP TABLE app.leave_types;
DROP TYPE app.leave_joiner_rule;
DROP TYPE app.leave_year_end;
DROP TYPE app.leave_credit_method;
