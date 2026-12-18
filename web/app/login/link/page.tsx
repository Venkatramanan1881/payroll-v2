"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { ErrorBox, Icon } from "@/components/ui";
import { api, tokens } from "@/lib/api";
import { useAction } from "@/lib/hooks";

/** Where an emailed Firebase sign-in link lands: ?org=&code= from the request, plus Firebase's oobCode (on this
 *  address, or inside the link it was redirected with). The server checks the code with Firebase and signs in. */
export default function SignInLinkPage() {
  return <Suspense><SignInLink /></Suspense>;
}

/** Firebase's one-time code, wherever this landing put it. */
function oobCode(q: URLSearchParams): string | null {
  const direct = q.get("oobCode");
  if (direct) return direct;
  for (const k of ["link", "deep_link_id"]) {
    const v = q.get(k);
    if (!v) continue;
    try {
      const inner = new URL(v).searchParams.get("oobCode");
      if (inner) return inner;
    } catch {}
  }
  return null;
}

function deviceId() {
  try {
    let id = localStorage.getItem("payroll.device");
    if (!id) localStorage.setItem("payroll.device", (id = crypto.randomUUID()));
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

function SignInLink() {
  const q = useSearchParams();
  const router = useRouter();
  const act = useAction();
  const [bad, setBad] = useState(false);
  const once = useRef(false);

  useEffect(() => {
    if (once.current) return;
    once.current = true;
    const org = (q.get("org") ?? "").toUpperCase(), code = (q.get("code") ?? "").toUpperCase(), oob = oobCode(q);
    if (!org || !code || !oob) return void setBad(true);
    const body = { org_short_code: org, employee_code: code, oob_code: oob, device: { id: deviceId(), platform: "web" } };
    act.run(() => api("/auth/employee/otp/link", { body, anonymous: true })).then((t) => {
      if (!t) return;
      tokens.set(t as Parameters<typeof tokens.set>[0]);
      try {
        localStorage.setItem("payroll.org", org);
      } catch {}
      router.replace("/portal");
    });
  }, [q, act, router]);

  return (
    <div className="center-page" style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 24 }}>
      <div className="card" style={{ maxWidth: 420, width: "100%", padding: 28 }}>
        <div className="stack">
          <h2 style={{ margin: 0 }}><Icon name="mail" /> Signing you in</h2>
          {bad ? (
            <p className="muted" style={{ margin: 0 }}>This link is incomplete. Open the newest sign-in email again, or ask for a new link.</p>
          ) : act.error ? (
            <>
              <p className="muted" style={{ margin: 0 }}>This sign-in link didn't work. Links work once and expire; ask for a new one.</p>
              <ErrorBox error={act.error} />
            </>
          ) : (
            <p className="muted" style={{ margin: 0 }}>Checking your link…</p>
          )}
          {(bad || act.error) && <Link className="btn main block" href="/login">Back to sign in</Link>}
        </div>
      </div>
    </div>
  );
}
