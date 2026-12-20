"""Adds a test organisation to STAGING with one employee for each punch case the daily review sorts out, punched
yesterday (India time). Never run it on production.

    python -P deploy/seed_punch_cases.py

Needs deploy/seed_staging.py to have run (it signs in with the vendor login in deploy/staging-logins.env). Creates
organisation PUNCH ("Punch Test Store"), its admin (login appended to staging-logins.env), one branch, the
supermarket lists, a General shift 09:00-18:00 with a fixed lunch 13:00-14:00, and the employees below, whose
punches go in as manual attendance. Running it again stops early when PUNCH exists.
"""
import datetime as dt
import os
import secrets
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))
from seed_staging import LOGINS, call, totp  # noqa: E402

ADMIN_EMAIL = "admin@punch.test"

# (name, what the day shows, punch pairs: (in, out), either may be None; an out before its in is the next morning)
CASES = [
    ("ANITHA NORMAL", "normal day: not in the review", [("09:00", "13:00"), ("14:00", "18:00")]),
    ("BALAJI ABSENT", "no punch: Leave review", []),
    ("CHITRA LATE", "late check-in: Late & early review", [("09:40", "13:00"), ("14:00", "18:00")]),
    ("DEEPAK EARLY", "early check-out: Late & early review", [("09:00", "13:00"), ("14:00", "16:30")]),
    ("ESWARI ONLY IN", "only a check-in: missed punch", [("09:00", None)]),
    ("FAROOK ONLY OUT", "only a check-out: missed punch", [(None, "18:00")]),
    ("GOWRI ODD", "three punches, no final check-out: missed punch", [("09:00", "13:00"), ("14:00", None)]),
    ("HARISH BREAKS", "three breaks on a one-break shift: more punches than breaks",
     [("09:00", "11:00"), ("11:15", "13:00"), ("14:00", "16:00"), ("16:20", "18:00")]),
    ("INDHU LONG LUNCH", "lunch 13:00-14:45: break too long", [("09:00", "13:00"), ("14:45", "18:00")]),
    ("JAGAN EARLY LUNCH", "lunch 11:00-12:00: break outside its time", [("09:00", "11:00"), ("12:00", "18:00")]),
    ("KAVYA LATE BREAKS", "late and an extra break: Punch review, permission offered",
     [("09:30", "11:00"), ("11:10", "13:00"), ("14:00", "18:00")]),
    ("LOKESH SHORT", "morning only, punches complete: short hours", [("09:00", "13:00")]),
    ("MANI MANY", "fourteen punches: too many punches",
     [("09:00", "10:00"), ("10:05", "11:00"), ("11:05", "12:00"), ("12:05", "13:00"), ("14:00", "15:00"), ("15:05", "16:00"), ("16:05", "18:00")]),
    ("NANDHU NIGHT", "check-out at 04:00 next morning: session too long", [("09:00", "04:00")]),
]


def env(name):
    for line in open(LOGINS, encoding="utf-8"):
        if line.startswith(name + "="):
            return line.split("=", 1)[1].strip()
    sys.exit(f"{name} missing from {LOGINS}")


def main():
    if not os.path.exists(LOGINS):
        sys.exit("Run deploy/seed_staging.py first: no staging logins.")
    if "ADMIN_EMAIL_PUNCH=" in open(LOGINS, encoding="utf-8").read():
        sys.exit("PUNCH looks seeded already (its login is in staging-logins.env).")
    day = (dt.datetime.now(dt.timezone(dt.timedelta(hours=5, minutes=30))).date() - dt.timedelta(days=1)).isoformat()

    step = call("POST", "/v1/vendor/auth/sign-in", {"email": env("VENDOR_EMAIL"), "password": env("VENDOR_PASSWORD")})
    vt = call("POST", "/v1/vendor/auth/mfa", {"mfa_token": step["mfa_token"], "totp_code": totp(env("VENDOR_TOTP_SECRET"))})["access_token"]
    plan = call("GET", "/v1/vendor/plans", token=vt)["items"][0]["id"]
    org = call("POST", "/v1/vendor/organisations", {
        "short_code": "PUNCH", "name": "Punch Test Store", "plan_id": plan, "employee_limit": 50,
        "limit_behaviour": "allow_and_alert", "admin_email": ADMIN_EMAIL, "admin_name": "Punch Admin"}, vt)
    print("organisation PUNCH created")

    pw = secrets.token_urlsafe(15)
    acc = call("POST", "/v1/auth/admin/accept-invite", {"invite_token": org["invite_token"], "password": pw})
    secret = acc["mfa_setup"]["secret"]
    at = call("POST", "/v1/auth/admin/mfa", {"mfa_token": acc["mfa_token"], "totp_code": totp(secret)})["access_token"]
    with open(LOGINS, "a", encoding="utf-8") as f:
        f.write(f"\n# Organisation PUNCH admin (punch cases test): /login (Email)\nADMIN_EMAIL_PUNCH={ADMIN_EMAIL}\n"
                f"ADMIN_PASSWORD_PUNCH={pw}\nADMIN_TOTP_SECRET_PUNCH={secret}\n")
    print("admin signed in; login added to staging-logins.env")

    call("POST", "/v1/org/lists/apply-template", {"sector": "supermarket"}, at)
    ids = {lst: [x["id"] for x in call("GET", f"/v1/org/lists/{lst}", token=at)["items"]]
           for lst in ["departments", "designations", "categories", "employee-types"]}
    group = call("GET", "/v1/org/payroll-groups", token=at)["items"][0]["id"]
    branch = call("POST", "/v1/org/branches", {"short_code": "MAIN", "name": "Main Store", "address": "1 Test Street, Madurai"}, at)["id"]
    shift = call("POST", "/v1/attendance/shifts", {
        "code": "GEN", "name": "General", "valid_from": "2026-04-01", "start_time": "09:00", "end_time": "18:00",
        "day_break": {"break_kind": "fixed", "break_minutes": 60, "break_start": "13:00", "break_end": "14:00"}}, at)["id"]

    entries = []
    for n, (name, about, pairs) in enumerate(CASES):
        e = call("POST", "/v1/employees", {
            "personal": {"full_name": name, "mobile": f"+9190001{n:05d}", "date_of_birth": f"199{n % 10}-0{n % 9 + 1}-15",
                         "gender": "female" if n % 2 == 0 else "male"},
            "joining_date": "2026-04-01", "initial_status": "active",
            "job": {"master_branch_id": branch, "department_id": ids["departments"][n % len(ids["departments"])],
                    "designation_id": ids["designations"][0], "category_id": ids["categories"][0],
                    "employee_type_id": ids["employee-types"][0], "payroll_group_id": group}}, at)
        call("PUT", f"/v1/attendance/employees/{e['id']}/shifts",
             {"effective_from": "2026-04-01", "default_shift_id": shift, "allowed_shift_ids": [], "reason": "Test shift"}, at, version='"1"')
        entries += [{"employee_id": e["id"], **({"in_time": i + ":00"} if i else {}), **({"out_time": o + ":00"} if o else {})} for i, o in pairs]
        print(f"  {name}: {about}")
    r = call("POST", "/v1/attendance/manual-attendance",
             {"branch_id": branch, "work_date": day, "reason": "Punch cases test", "entries": entries}, at)
    print(f"{r.get('created')} manual punches on {day}; failed: {r.get('failed')}")

    # The days are calculated in the background (staging polls its outbox every minute).
    for _ in range(30):
        time.sleep(10)
        items = call("GET", f"/v1/attendance/review?date={day}&show=all", token=at)["items"]
        if len(items) >= len(CASES) - 1:
            break
    for i in items:
        print(f"  {i['employee']['full_name']:<20} {i['kind']:<10} {', '.join(i['flags']) or '-'}  suggested {i['suggested']}")


if __name__ == "__main__":
    main()
