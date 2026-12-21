"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { signOut } from "@/components/Shell";
import { tokens } from "@/lib/api";

/** Minutes without mouse, keyboard, touch or scrolling, in every open tab, before the person is signed out. */
export const IDLE_MINUTES = 15;
const KEY = "payroll.active_at";

/** Notes activity now. Shared by all tabs through localStorage, so work in one tab keeps the others signed in. */
export function markActive() {
  try {
    localStorage.setItem(KEY, String(Date.now()));
  } catch {}
}

function idleFor(): number {
  try {
    const at = Number(localStorage.getItem(KEY) || 0);
    return at ? Date.now() - at : 0;
  } catch {
    return 0;
  }
}

/**
 * Signs the person out after IDLE_MINUTES with no activity, also when the page comes back after a closed laptop.
 * Background calls (notifications, refreshes) don't count as activity; only the person's own input does.
 */
export function useIdleSignOut(to = "/login") {
  const router = useRouter();
  useEffect(() => {
    if (!tokens.get()) return;
    let last = 0;
    const active = () => {
      const now = Date.now();
      if (now - last > 10_000) {
        last = now;
        markActive();
      }
    };
    let done = false;
    const check = () => {
      if (done || !tokens.get()) return;
      if (idleFor() > IDLE_MINUTES * 60_000) {
        done = true;
        signOut(router, `${to}?idle=1`);
      }
    };
    if (!localStorage.getItem(KEY)) markActive();
    check();
    const events = ["pointerdown", "pointermove", "keydown", "wheel", "scroll", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, active, { passive: true, capture: true }));
    const seen = () => document.visibilityState === "visible" && check();
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("focus", check);
    const t = window.setInterval(check, 30_000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, active, { capture: true }));
      document.removeEventListener("visibilitychange", seen);
      window.removeEventListener("focus", check);
      window.clearInterval(t);
    };
  }, [router, to]);
}
