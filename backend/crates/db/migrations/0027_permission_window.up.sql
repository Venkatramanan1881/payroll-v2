-- A permission entered on someone's behalf (Permissions page) carries the time it covers, e.g. 14:00-15:00.
-- A permission chosen in the daily review has none: it covers the late check-in and early check-out.
ALTER TABLE app.day_reviews
  ADD COLUMN permission_from time,
  ADD COLUMN permission_to   time,
  ADD CONSTRAINT day_reviews_permission_window CHECK (
    (permission_from IS NULL AND permission_to IS NULL)
    OR (outcome = 'permission' AND permission_from IS NOT NULL AND permission_to IS NOT NULL AND permission_from <> permission_to));
