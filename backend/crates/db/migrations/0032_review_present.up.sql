-- Daily review: the reviewer can mark an absentee present (worked, but no punch reached the system).
ALTER TABLE app.day_reviews DROP CONSTRAINT day_reviews_outcome_check;
ALTER TABLE app.day_reviews ADD CONSTRAINT day_reviews_outcome_check
  CHECK (outcome IN ('present', 'informed_leave', 'uninformed_leave', 'permission', 'mark', 'half_day', 'accepted'));
