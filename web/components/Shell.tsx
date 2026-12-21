"use client";
import { GlowDots } from "@/components/GlowDots";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api, tokens } from "@/lib/api";
import { useAccess, useApi, useCanManage } from "@/lib/hooks";
import { locate, NAV, NavPage } from "@/lib/nav";
import { setTheme as saveTheme } from "@/lib/theme";
import { GlobalSearch } from "./GlobalSearch";
import { SegTabs } from "./SegTabs";
import { Icon } from "./ui";

/** Closes when a click lands outside `ref`, or on Escape. */
function useDismiss(open: boolean, close: () => void, ref: React.RefObject<HTMLElement | null>, keep?: string) {
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!ref.current?.contains(t) && !(keep && t.closest(keep))) close();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key);
    };
  }, [open, close, ref, keep]);
}

export async function signOut(router: ReturnType<typeof useRouter>, to = "/login") {
  try {
    await api("/auth/sign-out", { method: "POST" });
  } catch {}
  tokens.set(null);
  router.replace(to);
}

/** Account menu with sign-out; shared by the app shell and the vendor console. `signOutTo` where sign-out should land. */
export function AccountMenu({ name, sub, signOutTo = "/login" }: { name: string; sub: string; signOutTo?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), ref);
  return (
    <div className="menu-wrap" ref={ref}>
      <button className="menu-btn" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="menu">
        <Icon name="account_circle" fill size={18} />
        <span className="name">{name}</span>
        <Icon name="expand_more" size={16} />
      </button>
      {open && (
        <div className="card menu" role="menu">
          <div className="menu-who">
            <b>{name}</b>
            <span>{sub}</span>
          </div>
          <div className="menu-sep" />
          <button className="menu-item" role="menuitem" onClick={() => signOut(router, signOutTo)}>
            <Icon name="logout" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  useEffect(() => {
    const read = () => setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
    read();
    window.addEventListener("themechange", read);
    return () => window.removeEventListener("themechange", read);
  }, []);
  const flip = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    saveTheme(next, true);
  };
  return (
    <button className="icon-btn boxed theme-toggle" onClick={flip} aria-label="Toggle light or dark theme" title={theme === "dark" ? "Light theme" : "Dark theme"}>
      <Icon name={theme === "dark" ? "light_mode" : "dark_mode"} />
    </button>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const access = useAccess();
  const can = useCanManage();
  const [drawer, setDrawer] = useState(false);
  const here = locate(path);
  // Self-service ("My…") pages show for an employee; management pages by permission;
  // always-on pages (Overview, Settings) only for staff — a plain employee sees just the Me section.
  const isEmp = access.user.kind === "employee";
  const isStaff = !isEmp || NAV.some((s) => s.pages.some((p) => !p.self && p.perm && can(...p.perm)));
  const show = (p: NavPage) => (p.self ? isEmp : p.perm ? can(...p.perm) : isStaff);
  const tabs = here?.section.pages.filter((p) => !p.hidden && show(p)) ?? [];
  // On narrow screens the top-bar menu scrolls sideways; keep the current page in view.
  useEffect(() => { document.querySelector('.top-tabs a[data-active="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [path]);
  const visible = NAV.map((s) => ({ ...s, pages: s.pages.filter(show) })).filter((s) => s.pages.length);
  const unread = useApi<{ unread_count: number }>("/attendance/me/notifications", { unread: true });
  useEffect(() => {
    setDrawer(false);
  }, [path]);

  return (
    <div className="shell">
      <GlowDots className="app-dots" />
      <nav className="rail" aria-label="Sections">
        <Link href={isEmp ? "/portal" : "/"} className="logo" aria-label="HRMS home">HR</Link>
        <div className="rail-sep" />
        <div className="rail-group">
          {visible.filter((s) => s.key !== "settings").map((s) => {
            const on = here?.section.key === s.key;
            return (
              // A section opens on its first page; its other pages are in the top bar.
              <Link key={s.key} href={s.pages[0].href} className={`rail-btn${on ? " on" : ""}`} aria-label={s.label} aria-current={on ? "page" : undefined}>
                <Icon name={s.icon} fill={on} />
                <span className="tip">{s.label}</span>
              </Link>
            );
          })}
        </div>
        <div className="rail-group bottom">
          {visible.filter((s) => s.key === "settings").map((s) => {
            const on = here?.section.key === s.key;
            return (
              <Link key={s.key} href={s.pages[0].href} className={`rail-btn${on ? " on" : ""}`} aria-label={s.label} aria-current={on ? "page" : undefined}>
                <Icon name={s.icon} fill={on} />
                <span className="tip">{s.label}</span>
              </Link>
            );
          })}
          <button className="rail-btn" aria-label="Sign out" onClick={() => signOut(router)}>
            <Icon name="logout" />
            <span className="tip">Sign out</span>
          </button>
        </div>
      </nav>

      {drawer && (
        <>
          <div className="drawer-bg" onClick={() => setDrawer(false)} aria-hidden />
          <aside className="drawer-nav" aria-label="Menu">
            <div className="flyout-head">
              <b><span className="logo" style={{ width: 30, height: 30, fontSize: 12 }}>HR</span>HRMS</b>
              <button className="icon-btn" onClick={() => setDrawer(false)} aria-label="Close menu"><Icon name="close" /></button>
            </div>
            <nav>
              {visible.map((s) => (
                <div key={s.key}>
                  <div className="grp"><Icon name={s.icon} />{s.label}</div>
                  {s.pages.filter((p) => !p.hidden).map((p) => (
                    <Link key={p.href} href={p.href} className={here?.page.href === p.href ? "on" : ""}>
                      <span>{p.label}</span>
                    </Link>
                  ))}
                </div>
              ))}
            </nav>
          </aside>
        </>
      )}

      <div className="shell-main">
        <header className="topbar">
          <button className="icon-btn mobile-only" onClick={() => setDrawer(true)} aria-label="Open menu">
            <Icon name="menu" />
          </button>
          {/* The section's pages sit in the top bar; a one-page section shows the breadcrumb instead. */}
          {/* A hidden page (an Organisation page opened from a Settings tile) shows "Settings / Page", Settings linking home. */}
          {here && !here.page.hidden && tabs.length > 1 ? (
            <div className="top-tabs">
              <SegTabs aria-label={here.section.label} items={tabs.map((p) => ({ label: p.label, href: p.href }))}
                value={Math.max(0, tabs.findIndex((p) => p.href === here.page.href))} />
            </div>
          ) : (
          <div className="crumb">
            {here ? (
              <>
                {here.page.hidden ? <Link href={here.section.pages[0].href}>{here.section.label}</Link> : <span>{here.section.label}</span>}
                <span aria-hidden>/</span>
                <b>{here.page.label}</b>
              </>
            ) : (
              <b>{access.org.name}</b>
            )}
          </div>
          )}
          <GlobalSearch />
          <ThemeToggle />
          <Link className="icon-btn boxed" href={isEmp ? "/portal/notifications" : "/notifications"} aria-label="Notifications">
            <Icon name="notifications" />
            {!!unread.data?.unread_count && <span className="badge">{unread.data.unread_count}</span>}
          </Link>
          <AccountMenu name={access.user.name} sub={`${access.org.name}${access.user.email ? ` · ${access.user.email}` : ""}`} />
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
