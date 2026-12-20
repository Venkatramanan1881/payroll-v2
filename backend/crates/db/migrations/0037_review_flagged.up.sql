-- Daily review: a punch issue can be flagged. The day keeps its calculation (nothing excused) and is listed as an
-- irregular punch, so it can be followed up; replaces "accept as is" for punch issues.
ALTER TABLE app.day_reviews DROP CONSTRAINT day_reviews_outcome_check;
ALTER TABLE app.day_reviews ADD CONSTRAINT day_reviews_outcome_check
  CHECK (outcome IN ('present', 'informed_leave', 'uninformed_leave', 'permission', 'mark', 'half_day', 'accepted', 'flagged'));
