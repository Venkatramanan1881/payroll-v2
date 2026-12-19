"use client";
import { useRouter, useSearchParams } from "next/navigation";
import QRCode from "qrcode";
import { Suspense, useEffect, useState } from "react";
import { GlowDots } from "@/components/GlowDots";
import { ThemeToggle } from "@/components/Shell";
import { IconInput } from "@/components/StaffSignIn";
import { Button, Code, ErrorBox, Field, Icon } from "@/components/ui";
import { api, tokens } from "@/lib/api";
import { useAction } from "@/lib/hooks";

// Invitation link /accept-invite?token=… for an organisation's admin: see who and which organisation,
// choose a password, add the authenticator (QR or key), then straight in (A7, A6).
type Preview = { email: string; display_name: string; organisation: { name: string; short_code: string } };
type Setup = { mfa_setup: { secret: string; otpauth_uri: string }; mfa_token: string };
const MIN = 12;

function Steps({ at }: { at: number }) {
  const steps = ["Password", "Authenticator", "Done"];
  return (
    <ol className="row" style={{ listStyle: "none", margin: 0, padding: 0, gap: 8, fontSize: 13 }}>
      {steps.map((s, i) => (
        <li key={s} className="row" style={{ gap: 6, color: i <= at ? "var(--text)" : "var(--muted)", fontWeight: i === at ? 600 : 400 }}>
          <span
            style={{
              width: 22, height: 22, borderRadius: 11, display: "grid", placeItems: "center", fontSize: 12,
              background: i < at ? "var(--accent)" : i === at ? "var(--tint-strong)" : "var(--border)",
              color: i < at ? "var(--on-accent)" : "inherit",
            }}
          >
            {i < at ? <Icon name="check" /> : i + 1}
          </span>
          {s}
          {i < steps.length - 1 && <span aria-hidden style={{ color: "var(--muted)", margin: "0 2px" }}>›</span>}
        </li>
      ))}
    </ol>
  );
}

function Invite() {
  const router = useRouter();
  const token = useSearchParams().get("token") ?? "";
  const act = useAction();
  const [who, setWho] = useState<Preview | null>(null);
  const [bad, setBad] = useState<string | null>(token ? null : "This page needs the link from your invitation.");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [setup, setSetup] = useState<Setup | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!token) return;
    api<Preview>(`/auth/admin/invite?token=${encodeURIComponent(token)}`, { anonymous: true })
      .then(setWho)
      .catch(() => setBad("This invitation has expired or was already used. Ask whoever invited you for a new link."));
  }, [token]);
  useEffect(() => {
    if (setup) QRCode.toDataURL(setup.mfa_setup.otpauth_uri, { margin: 1, width: 200 }).then(setQr).catch(() => setQr(null));
  }, [setup]);

  const long = password.length >= MIN;
  const same = password.length > 0 && password === again;
  const accept = (e: React.FormEvent) => {
    e.preventDefault();
    if (!long || !same) return;
    act.run(() => api<Setup>("/auth/admin/accept-invite", { body: { invite_token: token, password }, anonymous: true })).then((r) => r && setSetup(r));
  };
  const finish = (e: React.FormEvent) => {
    e.preventDefault();
    act.run(() => api("/auth/admin/mfa", { body: { mfa_token: setup!.mfa_token, totp_code: code }, anonymous: true })).then((t) => {
      if (!t) return;
      tokens.set(t);
      router.replace("/");
    });
  };
  const copyKey = () => {
    navigator.clipboard?.writeText(setup!.mfa_setup.secret).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  };
  const Check = ({ ok, children }: { ok: boolean; children: React.ReactNode }) => (
    <li className="row" style={{ gap: 6, color: ok ? "var(--good)" : "var(--muted)" }}>
      <Icon name={ok ? "check_circle" : "radio_button_unchecked"} /> {children}
    </li>
  );

  return (
    <div className="auth-form signin">
      <GlowDots />
      <ThemeToggle />
      <div className="auth-box glass" style={{ maxWidth: 480 }}>
        <div className="brand-row">
          <span className="logo">HR</span>
          HRMS
        </div>
        <div>
          <span className="tile"><Icon name="how_to_reg" fill /></span>
          <h1 style={{ marginTop: 12 }}>{who ? `Set up ${who.organisation.name}` : "Accept invitation"}</h1>
          <p className="muted" style={{ margin: "6px 0 0", fontSize: 14 }}>
            {who
              ? `You've been invited as the administrator of ${who.organisation.name} (${who.organisation.short_code}). You'll manage its branches, employees, attendance and other users.`
              : "Create your administrator account."}
          </p>
        </div>

        {bad ? (
          <div className="note">{bad}</div>
        ) : !who ? (
          <p className="muted">Checking your invitation…</p>
        ) : !setup ? (
          <form className="stack" onSubmit={accept}>
            <Steps at={0} />
            <Field label="Name">
              <IconInput icon="person" value={who.display_name} readOnly />
            </Field>
            <Field label="Email" hint="You'll sign in with this">
              <IconInput icon="mail" type="email" autoComplete="username" value={who.email} readOnly />
            </Field>
            <Field label="Choose a password">
              <IconInput icon="lock" secret autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus />
            </Field>
            <Field label="Type it again">
              <IconInput icon="lock" secret autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required />
            </Field>
            <ul className="stack small" style={{ listStyle: "none", margin: 0, padding: 0, gap: 4 }}>
              <Check ok={long}>At least {MIN} characters ({password.length} now)</Check>
              <Check ok={same}>Both passwords match</Check>
            </ul>
            <ErrorBox error={act.error} />
            <Button kind="main" type="submit" className="block" disabled={act.busy || !long || !same}>
              {act.busy ? "Saving…" : "Continue"}
            </Button>
          </form>
        ) : (
          <form className="stack" onSubmit={finish}>
            <Steps at={1} />
            <p className="muted" style={{ margin: 0, fontSize: 14 }}>
              Every sign-in also asks for a code from an authenticator app (Google Authenticator, Microsoft Authenticator…). Scan this with the app:
            </p>
            {qr && (
              <img src={qr} alt="QR code for your authenticator app" width={200} height={200}
                   style={{ alignSelf: "center", borderRadius: 12, background: "#fff", padding: 8 }} />
            )}
            <details>
              <summary className="small" style={{ cursor: "pointer" }}>Can't scan? Enter the key instead</summary>
              <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                <Code>{setup.mfa_setup.secret.match(/.{1,4}/g)?.join(" ")}</Code>
                <Button kind="link" type="button" onClick={copyKey}>{copied ? "Copied" : "Copy"}</Button>
                <a className="small" href={setup.mfa_setup.otpauth_uri}>Open in authenticator app</a>
              </div>
            </details>
            <Field label="Code from the app">
              <IconInput icon="pin" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
                         onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} required autoFocus />
            </Field>
            <ErrorBox error={act.error} />
            <Button kind="main" type="submit" className="block" disabled={act.busy || code.length !== 6}>
              {act.busy ? "Checking…" : "Finish and sign in"}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense>
      <Invite />
    </Suspense>
  );
}
