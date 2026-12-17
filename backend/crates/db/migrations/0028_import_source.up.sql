-- What an attendance upload was read as: the file layout recognised (punch log, daily in/out report, monthly grid,
-- the device's Total Punches Report, the app's template …) and a summary (punches, employees, dates, unmatched branches).
ALTER TABLE app.attendance_imports ADD COLUMN source jsonb;
