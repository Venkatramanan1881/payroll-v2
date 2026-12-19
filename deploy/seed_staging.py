"""Fills an empty STAGING database with demo data: a vendor login, a plan, and a demo organisation ("DEMO")
with its admin, the supermarket lists, two branches and twelve made-up employees. Never run it on production.

    python -P deploy/seed_staging.py

Works through the staging API like a person would (every server check runs). The vendor account is created with
the `vendor_user` tool, because there is no route for it. Logins (passwords and authenticator secrets) are
written to deploy/staging-logins.env, which git ignores. Running it again on a seeded database stops early.
"""
import base64, hashlib, hmac, json, os, secrets, struct, subprocess, sys, time, urllib.error, urllib.request, uuid

PROJECT = "payroll-516415"
API = "https://payroll-api-staging-30571728972.asia-south1.run.app"
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
LOGINS = os.path.join(ROOT, "deploy", "staging-logins.env")
VENDOR_EMAIL, ADMIN_EMAIL = "vendor@staging.test", "admin@demo.test"


def secret(name):
    v = subprocess.run(f"gcloud secrets versions access latest --secret {name} --project {PROJECT}",
                       capture_output=True, text=True, shell=True).stdout
    if not v:
        sys.exit(f"Could not read secret {name}")
    return v


def totp(b32):
    key = base64.b32decode(b32.upper() + "=" * (-len(b32) % 8))
    mac = hmac.new(key, struct.pack(">Q", int(time.time()) // 30), hashlib.sha1).digest()
    o = mac[-1] & 15
    return f"{(struct.unpack('>I', mac[o:o + 4])[0] & 0x7FFFFFFF) % 1_000_000:06d}"


def call(method, path, body=None, token=None, version=None):
    req = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body is not None else None)
    req.add_header("content-type", "application/json")
    if method != "GET":
        req.add_header("Idempotency-Key", str(uuid.uuid4()))
    if token:
        req.add_header("authorization", f"Bearer {token}")
    if version:
        req.add_header("If-Match", version)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        sys.exit(f"{method} {path} -> {e.code}: {e.read().decode()[:400]}")


def main():
    staging_url = secret("STAGING_DATABASE_URL")
    if staging_url.strip() == secret("DATABASE_URL").strip():
        sys.exit("STAGING_DATABASE_URL is the production database. Refusing.")
    if os.path.exists(LOGINS):
        sys.exit(f"{LOGINS} exists: staging looks seeded already. Delete it to seed a fresh staging database.")
    logins = []

    # 1. Vendor account (no route: the vendor_user tool, run against staging's database and keys).
    vendor_pw = secrets.token_urlsafe(15)
    env = dict(os.environ, DATABASE_URL=staging_url, JWT_SECRET=secret("STAGING_JWT_SECRET"),
               TOTP_ENCRYPTION_KEY=secret("STAGING_TOTP_ENCRYPTION_KEY"))
    out = subprocess.run(["cargo", "run", "-q", "-p", "api", "--bin", "vendor_user", "--", VENDOR_EMAIL, "Staging Vendor"],
                         input=vendor_pw + "\n", capture_output=True, text=True, cwd=os.path.join(ROOT, "backend"), env=env)
    if out.returncode:
        sys.exit("vendor_user failed: " + out.stderr[-400:])
    vendor_totp = next(l.split(":", 1)[1].strip() for l in out.stdout.splitlines() if l.strip().startswith("secret:"))
    logins += ["# Vendor console: /vendor/login", f"VENDOR_EMAIL={VENDOR_EMAIL}", f"VENDOR_PASSWORD={vendor_pw}",
               f"VENDOR_TOTP_SECRET={vendor_totp}", ""]
    print("vendor account created")

    # 2. Vendor sign-in, a plan, and the demo organisation.
    step = call("POST", "/v1/vendor/auth/sign-in", {"email": VENDOR_EMAIL, "password": vendor_pw})
    vt = call("POST", "/v1/vendor/auth/mfa", {"mfa_token": step["mfa_token"], "totp_code": totp(vendor_totp)})["access_token"]
    plan = call("POST", "/v1/vendor/plans", {"code": "standard", "name": "Standard", "includes_mobile_app": True}, vt)
    org = call("POST", "/v1/vendor/organisations", {
        "short_code": "DEMO", "name": "Demo Supermarket", "plan_id": plan["id"], "employee_limit": 100,
        "limit_behaviour": "allow_and_alert", "admin_email": ADMIN_EMAIL, "admin_name": "Demo Admin"}, vt)
    print("organisation DEMO created")

    # 3. The admin accepts the invite and sets up the authenticator.
    admin_pw = secrets.token_urlsafe(15)
    acc = call("POST", "/v1/auth/admin/accept-invite", {"invite_token": org["invite_token"], "password": admin_pw})
    admin_totp = acc["mfa_setup"]["secret"]
    at = call("POST", "/v1/auth/admin/mfa", {"mfa_token": acc["mfa_token"], "totp_code": totp(admin_totp)})["access_token"]
    logins += ["# Organisation DEMO admin: /login (Email)", f"ADMIN_EMAIL={ADMIN_EMAIL}", f"ADMIN_PASSWORD={admin_pw}",
               f"ADMIN_TOTP_SECRET={admin_totp}", ""]
    print("admin signed in")

    # 4. Lists, branches and employees.
    call("POST", "/v1/org/lists/apply-template", {"sector": "supermarket"}, at)
    ids = {}
    for lst in ["departments", "designations", "categories", "employee-types"]:
        ids[lst] = [x["id"] for x in call("GET", f"/v1/org/lists/{lst}", token=at)["items"]]
    group = call("GET", "/v1/org/payroll-groups", token=at)["items"][0]["id"]
    branches = [call("POST", "/v1/org/branches", {"short_code": c, "name": n, "address": a}, at)["id"]
                for c, n, a in [("MAIN", "Main Road Store", "12 Main Road, Madurai"), ("NORTH", "North Street Store", "4 North Street, Madurai")]]
    people = ["ANITHA R", "BALAJI K", "CHITRA S", "DEEPAK M", "ESWARI P", "FAROOK A",
              "GOWRI V", "HARISH N", "INDHU T", "JAGAN R", "KAVYA L", "LOKESH B"]
    for n, name in enumerate(people):
        call("POST", "/v1/employees", {
            "personal": {"full_name": name, "mobile": f"+9190000{n:05d}", "date_of_birth": f"199{n % 10}-0{n % 9 + 1}-15",
                         "gender": "female" if n % 2 == 0 else "male"},
            "joining_date": "2026-04-01", "initial_status": "active",
            "job": {"master_branch_id": branches[n % 2], "department_id": ids["departments"][n % len(ids["departments"])],
                    "designation_id": ids["designations"][n % len(ids["designations"])],
                    "category_id": ids["categories"][0], "employee_type_id": ids["employee-types"][0],
                    "payroll_group_id": group}}, at)
    print(f"{len(people)} employees created")

    with open(LOGINS, "w", encoding="utf-8") as f:
        f.write("# Staging logins written by deploy/seed_staging.py (git-ignored). Staging only.\n"
                "# Add the TOTP secrets to an authenticator app (manual entry, time-based, 6 digits).\n\n" + "\n".join(logins))
    print(f"Logins written to {LOGINS}")


if __name__ == "__main__":
    main()
