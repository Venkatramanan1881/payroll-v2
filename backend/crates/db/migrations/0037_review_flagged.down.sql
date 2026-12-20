-- Fails while any review still has the outcome 'flagged'; change those first.
ALTER TABLE app.day_reviews DROP CONSTRAINT day_reviews_outcome_check;
ALTER TABLE app.day_reviews ADD CONSTRAINT day_reviews_outcome_check
  CHECK (outcome IN ('present', 'informed_leave', 'uninformed_leave', 'permission', 'mark', 'half_day', 'accepted'));
