-- Daily review: an informed leave names the leave type it uses up; the day becomes an approved one-day leave
-- request (source daily_review) that debits that balance.
ALTER TABLE app.day_reviews ADD COLUMN leave_type_id uuid;
ALTER TABLE app.day_reviews ADD CONSTRAINT day_reviews_leave_type_fk FOREIGN KEY (org_id, leave_type_id) REFERENCES app.leave_types (org_id, id);
ALTER TABLE app.day_reviews ADD CONSTRAINT day_reviews_leave_type_ck CHECK (leave_type_id IS NULL OR outcome = 'informed_leave');
