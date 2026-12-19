"use client";
import { GlowDots } from "@/components/GlowDots";
import { ThemeToggle } from "@/components/Shell";
import { StaffSignIn } from "@/components/StaffSignIn";
import { Icon } from "@/components/ui";

// The vendor (operator) console has its own sign-in, separate from the client app (BRD Q19):
// vendor accounts are cross-organisation and never carry a single-org scope.
export default function VendorLogin() {
  return (
    <div className="auth-form signin">
      <GlowDots />
      <ThemeToggle />
      <div className="auth-box glass">
        <div className="brand-row">
          <span className="logo">HR</span>
          HRMS
        </div>
        <div>
          <span className="tile"><Icon name="shield_person" fill /></span>
          <h1 style={{ marginTop: 12 }}>Vendor console</h1>
          <p className="muted" style={{ margin: "6px 0 0", fontSize: 14 }}>Sign in to manage organisations, plans and health.</p>
        </div>
        <StaffSignIn who="vendor" />
      </div>
    </div>
  );
}
