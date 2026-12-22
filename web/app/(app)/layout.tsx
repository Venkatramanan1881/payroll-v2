"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { GlowDots } from "@/components/GlowDots";
import { Shell, signOut, ThemeToggle } from "@/components/Shell";
import { Button, ErrorBox, Icon, Loading } from "@/components/ui";
import { api, ApiError, tokens } from "@/lib/api";
import { Access, AccessContext } from "@/lib/hooks";
import { useIdleSignOut } from "@/lib/idle";
import { applyOrgLook } from "@/lib/theme";
import { ChangePin } from "./portal/ChangePin";

// One shell for every signed-in user; /me/access says which sections they see.
// Staff (admin kind) and employees (own self-service) both land here — the nav adapts to their roles.
export default function AppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [access, setAccess] = useState<Access | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  useIdleSignOut();
  const load = useCallback(() => {
    setError(null);
    api<Access>("/me/access").then((a) => {
      applyOrgLook(a.appearance);
      setAccess(a);
    }, setError);
  }, []);
  useEffect(() => {
    if (!tokens.get()) return router.replace("/login");
    load();
  }, [router, load]);

  // An employee who signed in with a temporary PIN sets their own before anything else.
  if (error?.code === "pin_change_required")
    return (
      <div className="auth-form pin-page signin">
        <GlowDots />
        <ThemeToggle />
        <div className="card auth-box pin-card glass">
          <div className="brand-row">
            <span className="logo">HR</span>
            HRMS
          </div>
          <span className="tile"><Icon name="lock_reset" fill /></span>
          <div>
            <h1>Set your PIN</h1>
            <p className="muted" style={{ margin: "6px 0 0", fontSize: 14 }}>Welcome. Choose your own 6-digit PIN: you&apos;ll use it with your employee code to sign in from now on.</p>
          </div>
          <ChangePin first onDone={load} />
          <Button kind="link" onClick={() => signOut(router)}>Not you? Sign out</Button>
        </div>
      </div>
    );
  if (error) return <div className="content"><ErrorBox error={error} /></div>;
  if (!access) return <Loading full />;
  return (
    <AccessContext.Provider value={access}>
      <Shell>{children}</Shell>
    </AccessContext.Provider>
  );
}
