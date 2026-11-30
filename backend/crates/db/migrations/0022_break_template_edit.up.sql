-- 0022 A break template no shift version uses can be edited in full (the API refuses once one does).
GRANT UPDATE (code, paid, minutes, window_start, window_end) ON app.break_templates TO app_api;
