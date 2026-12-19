"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, ErrorBox, Field, Icon } from "@/components/ui";
import { api, tokens } from "@/lib/api";
import { useAction } from "@/lib/hooks";

/** Text input with a leading icon; `secret` adds a show/hide button. */
export function IconInput({ icon, secret, ...p }: { icon: string; secret?: boolean } & React.InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false);
  return (
    <div className="with-icon">
      <Icon name={icon} />
      <input {...p} type={secret && !show ? "password" : p.type ?? "text"} style={secret ? { paddingRight: 42 } : undefined} />
      {secret && (
        <button type="button" className="icon-btn reveal" onClick={() => setShow(!show)} aria-label={show ? "Hide" : "Show"} title={show ? "Hide" : "Show"}>
          <Icon name={show ? "visibility_off" : "visibility"} />
        </button>
      )}
    </div>
  );
}

/** Email + password; then the authenticator code, unless the server signs in straight away (MFA_DISABLED). */
export function StaffSignIn({ who }: { who: "admin" | "vendor" }) {
  const router = useRouter();
  const act = useAction();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfa, setMfa] = useState<{ mfa_token: string; mfa_setup_required?: boolean } | null>(null);
  const [code, setCode] = useState("");
  const base = who === "admin" ? "/auth/admin" : "/vendor/auth";
  // Vendor tokens carry no refresh token (vendor.rs): the vendor signs in again when the hour is up.
  const done = (t: { access_token: string; refresh_token: string }) => {
    tokens.set(t);
    router.replace(who === "admin" ? "/attendance/reports?report=r1" : "/vendor");
  };

  const step1 = (e: React.FormEvent) => {
    e.preventDefault();
    act.run(() => api(`${base}/sign-in`, { body: { email: email.trim(), password }, anonymous: true })).then((r) => r && (r.access_token ? done(r) : setMfa(r)));
  };
  const step2 = (e: React.FormEvent) => {
    e.preventDefault();
    act.run(() => api(`${base}/mfa`, { body: { mfa_token: mfa!.mfa_token, totp_code: code }, anonymous: true })).then((t) => t && done(t));
  };

  return !mfa ? (
    <form className="stack" onSubmit={step1}>
      <Field label="Email">
        <IconInput icon="mail" type="email" autoComplete="username" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
      </Field>
      <Field label="Password">
        <IconInput icon="lock" secret autoComplete="current-password" placeholder="Your password" value={password} onChange={(e) => setPassword(e.target.value)} required />
      </Field>
      <ErrorBox error={act.error} />
      <Button kind="main" type="submit" className="block" disabled={act.busy}>
        {act.busy ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  ) : (
    <form className="stack" onSubmit={step2}>
      <p className="muted" style={{ margin: 0 }}>Enter the 6-digit code from your authenticator app.</p>
      {mfa.mfa_setup_required && <div className="note">This account has no authenticator set up yet. Use the link from your invitation email.</div>}
      <Field label="Authenticator code">
        <IconInput icon="pin" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus required />
      </Field>
      <ErrorBox error={act.error} />
      <div className="spread">
        <Button kind="link" onClick={() => { setMfa(null); setCode(""); }}>Back</Button>
        <Button kind="main" type="submit" disabled={act.busy}>Sign in</Button>
      </div>
    </form>
  );
}
