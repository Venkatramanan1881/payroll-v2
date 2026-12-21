"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { GlowDots } from "@/components/GlowDots";
import { ThemeToggle } from "@/components/Shell";
import { IconInput, StaffSignIn } from "@/components/StaffSignIn";
import { Button, ErrorBox, Field, Icon, Tabs } from "@/components/ui";
import { api, tokens } from "@/lib/api";
import { useAction } from "@/lib/hooks";

// How you sign in, not who you are: both methods land in the same app, which shows screens by role.
type Method = "email" | "code";
const SUB: Record<Method, string> = {
  email: "Sign in with your work email and password.",
  code: "Sign in with your organisation code, employee code and PIN.",
};
const POINTS = [
  { i: "group", t: "Employee master", d: "One record per person: job history, status changes and portal access." },
  { i: "fingerprint", t: "Attendance", d: "Punches, shifts, rosters and policies worked out into daily results." },
  { i: "admin_panel_settings", t: "Roles and settings", d: "Control who sees what, and how your organisation's rules apply." },
];

// Sign-in for org users: staff by email + password (A5, A6) and employees by code + PIN (A1–A3).
// The vendor console has its own sign-in at /vendor/login.
export default function Login() {
  const [method, setMethod] = useState<Method>("email");
  // Sent here by the idle sign-out (lib/idle.ts).
  const [idle, setIdle] = useState(false);
  useEffect(() => setIdle(new URLSearchParams(location.search).has("idle")), []);
  return (
    <div className="auth signin">
      <GlowDots />
      <ThemeToggle />
      {/* One frosted glass panel over the dots: the glow shows through it as the cursor passes behind. */}
      <div className="auth-glass glass">
      <section className="auth-brand" aria-hidden>
        <div className="brand-row">
          <span className="logo">HR</span>
          HRMS
        </div>
        <div>
          <h2>Payroll, attendance and people, <em>in one place.</em></h2>
          <p className="lead">The workspace your HR and operations teams use every day.</p>
          <ul className="auth-points">
            {POINTS.map((p) => (
              <li key={p.t}>
                <span className="tile"><Icon name={p.i} fill /></span>
                <span><b>{p.t}</b>{p.d}</span>
              </li>
            ))}
          </ul>
        </div>
        <footer>© {new Date().getFullYear()} HRMS</footer>
      </section>

      <section className="auth-form">
        <div className="auth-box">
          <div>
            <h1>Welcome back</h1>
            <p className="muted" style={{ margin: "6px 0 0", fontSize: 14 }}>{SUB[method]}</p>
          </div>
          {idle && <div className="note" role="status">You were signed out after 15 minutes without activity. Sign in again to continue.</div>}
          <Tabs
            value={method}
            onChange={setMethod}
            tabs={[
              { value: "email", label: "Email" },
              { value: "code", label: "Employee code" },
            ]}
          />
          {method === "code" ? <EmployeeSignIn key="e" /> : <StaffSignIn key="a" who="admin" />}
          <p className="auth-help">Trouble signing in? Ask your HR or system administrator.</p>
        </div>
      </section>
      </div>
    </div>
  );
}

/** A browser id kept across visits, so HR sees "new device" only for a new browser (AC-EM-19.7). */
function deviceId() {
  try {
    let id = localStorage.getItem("payroll.device");
    if (!id) localStorage.setItem("payroll.device", (id = crypto.randomUUID()));
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

/** Organisation code + employee code, then the PIN or a code sent by email. */
function EmployeeSignIn() {
  const router = useRouter();
  const act = useAction();
  const [f, setF] = useState(() => {
    try {
      return { org: localStorage.getItem("payroll.org") ?? "", code: "", secret: "" };
    } catch {
      return { org: "", code: "", secret: "" };
    }
  });
  const [byEmail, setByEmail] = useState(false);
  const [sent, setSent] = useState(false);
  // How the server emails: a sign-in link (Firebase) or a 6-digit code.
  const [delivery, setDelivery] = useState<"link" | "code">("code");
  const ids = { org_short_code: f.org.trim().toUpperCase(), employee_code: f.code.trim().toUpperCase() };
  const digits = (v: string) => v.replace(/\D/g, "").slice(0, 6);

  const sendCode = () =>
    act.run(() => api<{ delivery?: "link" | "code" }>("/auth/employee/otp/request", { body: ids, anonymous: true })).then((r) => {
      if (r === undefined) return;
      setDelivery(r?.delivery === "link" ? "link" : "code");
      setSent(true);
    });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (byEmail && (!sent || delivery === "link")) return void sendCode();
    const device = { id: deviceId(), platform: "web" };
    const body = byEmail ? { ...ids, code: f.secret, device } : { ...ids, pin: f.secret, device };
    act.run(() => api(byEmail ? "/auth/employee/otp/verify" : "/auth/employee/sign-in", { body, anonymous: true })).then((t) => {
      if (!t) return;
      tokens.set(t);
      try {
        localStorage.setItem("payroll.org", ids.org_short_code);
      } catch {}
      router.replace("/portal");
    });
  };
  const locked = act.error?.code === "account_locked" ? String(act.error.meta?.locked_until ?? "") : "";

  return (
    <form className="stack" onSubmit={submit}>
      <div className="grid2" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <Field label="Organisation code">
          <IconInput icon="domain" placeholder="e.g. DEV1" value={f.org} autoCapitalize="characters" onChange={(e) => setF({ ...f, org: e.target.value.toUpperCase() })} required disabled={sent} />
        </Field>
        <Field label="Employee code">
          <IconInput icon="badge" placeholder="Your code" value={f.code} autoCapitalize="characters" autoComplete="username" onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} required disabled={sent} />
        </Field>
      </div>
      {!byEmail ? (
        <Field label="PIN">
          <IconInput icon="lock" secret inputMode="numeric" autoComplete="current-password" placeholder="6 digits" value={f.secret} onChange={(e) => setF({ ...f, secret: digits(e.target.value) })} required />
        </Field>
      ) : sent && delivery === "link" ? (
        <div className="note">If HR has an email for you, a sign-in link is on its way. Open it on this device to sign in. Check spam if it hasn't come in a minute.</div>
      ) : sent ? (
        <Field label="Code from your email" hint="Valid for 10 minutes.">
          <IconInput icon="pin" inputMode="numeric" autoComplete="one-time-code" value={f.secret} onChange={(e) => setF({ ...f, secret: digits(e.target.value) })} autoFocus required />
        </Field>
      ) : (
        <p className="muted small" style={{ margin: 0 }}>We'll email you a way to sign in, at the address HR has on file.</p>
      )}
      {locked && <div className="note">Too many wrong tries. Try again after {new Date(locked).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}, or ask HR to unlock you.</div>}
      <ErrorBox error={locked ? null : act.error} />
      <Button kind="main" type="submit" className="block" disabled={act.busy}>
        {act.busy ? "Please wait…" : byEmail && sent && delivery === "link" ? "Send the link again" : byEmail && !sent ? "Email me a sign-in link" : "Sign in"}
      </Button>
      <Button
        kind="link"
        onClick={() => {
          setByEmail(!byEmail);
          setSent(false);
          setF({ ...f, secret: "" });
          act.setError(null);
        }}
      >
        {byEmail ? "Use my PIN instead" : "Forgot PIN? Sign in by email"}
      </Button>
    </form>
  );
}
