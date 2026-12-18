"use client";
import Link from "next/link";
import { useState } from "react";
import { Icon, PageHead } from "@/components/ui";
import { useAccess, useApi, useCan } from "@/lib/hooks";

type Items = { items: { state?: string }[] };
type Users = { items: { id: string; state: string; roles: { name: string }[] }[] };
const active = (d?: Items | null) => (d ? d.items.filter((i) => i.state !== "inactive").length : undefined);

type T = { href: string; icon: string; label: string; about: string; n?: number };

/** One settings area as a square tile: a large icon, its name, and a count where one helps. */
function Tile({ href, icon, label, about, n }: T) {
  return (
    <Link href={href} className="card svc-tile" title={about}>
      {n !== undefined && <span className="svc-n">{n}</span>}
      <span className="svc-icon"><Icon name={icon} fill /></span>
      <b>{label}</b>
    </Link>
  );
}

const initials = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

/** Settings home: the organisation and who is signed in, then every settings area as tiles, grouped and searchable. */
export default function SettingsHome() {
  const can = useCan();
  const access = useAccess();
  const [q, setQ] = useState("");
  const lists = can("employee.view", "org.lists.manage");
  const cats = useApi<Items>(lists ? "/org/lists/categories" : null);
  const types = useApi<Items>(lists ? "/org/lists/employee-types" : null);
  const exits = useApi<Items>(lists ? "/org/lists/exit-reasons" : null);
  const depts = useApi<Items>(lists ? "/org/lists/departments" : null);
  const desigs = useApi<Items>(lists ? "/org/lists/designations" : null);
  const branches = useApi<Items>(can("employee.view", "org.branch.manage") ? "/org/branches" : null);
  const contractors = useApi<Items>(can("employee.view", "org.contractor.manage") ? "/org/contractors" : null);
  const groups = useApi<Items>(can("employee.view", "org.payroll_group.manage") ? "/org/payroll-groups" : null);
  const fields = useApi<Items>(can("employee.view", "employee.custom_fields.manage") ? "/org/custom-fields" : null);
  const breaks = useApi<Items>(can("attendance.shift.manage", "attendance.roster.view") ? "/attendance/break-templates" : null);
  const policySets = useApi<Items>(can("attendance.policy.manage", "attendance.day.view") ? "/attendance/policy-sets" : null);
  const assignments = useApi<Items>(can("attendance.policy.manage") ? "/attendance/policy-assignments" : null);
  const leaveTypes = useApi<Items>(can("leave.manage", "leave.approve") ? "/leave/types" : null);
  const users = useApi<Users>(can("access.role.assign") ? "/access/users" : null);
  const roles = useApi<Items>(can("access.role.edit", "access.role.assign") ? "/access/roles" : null);

  const activeUsers = users.data?.items.filter((u) => u.state === "active").length;
  const myRoles = users.data?.items.find((u) => u.id === access.user.id)?.roles.map((r) => r.name) ?? [];

  const groupsOf: { title: string; tiles: (T | false)[] }[] = [
    {
      title: "Organisation",
      tiles: [
        can("employee.view", "org.settings.edit") && { href: "/org/settings", icon: "tune", label: "Employee settings", about: "Employee codes, required fields and rules" },
        can("employee.view", "org.branch.manage") && { href: "/org/branches", icon: "store", label: "Branches", about: "Shops and offices", n: active(branches.data) },
        lists && { href: "/org/departments", icon: "corporate_fare", label: "Departments", about: "Departments", n: active(depts.data) },
        lists && { href: "/org/designations", icon: "work", label: "Designations", about: "Job titles", n: active(desigs.data) },
        lists && { href: "/org/lists?list=employee-types", icon: "badge", label: "Employee types", about: "Permanent, part time, trainee…", n: active(types.data) },
        lists && { href: "/org/lists?list=categories", icon: "category", label: "Categories", about: "Staff categories", n: active(cats.data) },
        lists && { href: "/org/lists?list=exit-reasons", icon: "logout", label: "Exit reasons", about: "Why people leave", n: active(exits.data) },
        can("employee.view", "org.contractor.manage") && { href: "/org/contractors", icon: "engineering", label: "Contractors", about: "Active contractors", n: active(contractors.data) },
        can("employee.view", "org.payroll_group.manage") && { href: "/org/payroll-groups", icon: "groups", label: "Payroll groups", about: "Active payroll groups", n: active(groups.data) },
        can("employee.view", "employee.custom_fields.manage") && { href: "/org/custom-fields", icon: "dynamic_form", label: "Custom fields", about: "Extra employee fields", n: active(fields.data) },
        can("employee.bulk_import") && { href: "/employees/imports", icon: "upload_file", label: "Bulk import", about: "Add or update employees from a file" },
      ],
    },
    {
      title: "Attendance",
      tiles: [
        can("attendance.policy.manage", "attendance.day.view") && { href: "/attendance/policies", icon: "policy", label: "Policy sets", about: "Attendance rules, versioned", n: active(policySets.data) },
        can("attendance.policy.manage") && { href: "/attendance/assignments", icon: "account_tree", label: "Policy assignments", about: "Which set each group gets", n: active(assignments.data) },
        can("attendance.shift.manage", "attendance.roster.view") && { href: "/attendance/breaks", icon: "free_breakfast", label: "Break templates", about: "Breaks shifts can use", n: active(breaks.data) },
        can("attendance.fence.manage") && { href: "/attendance/fences", icon: "location_on", label: "Geo-fences", about: "Where the app and web may punch from, per branch" },
        can("notification.settings.manage") && { href: "/attendance/notifications", icon: "notifications_active", label: "Notifications", about: "Who is told about missed punches and requests" },
        can("attendance.policy.manage", "attendance.day.view") && { href: "/attendance/settings-history", icon: "history", label: "Settings history", about: "Policy set versions and assignments over time" },
      ],
    },
    {
      title: "Leave",
      tiles: [
        can("leave.manage", "leave.approve") && { href: "/leave/types", icon: "beach_access", label: "Leave types", about: "Paid and unpaid leave, credits, carry forward and encashment", n: active(leaveTypes.data) },
        can("attendance.policy.manage", "attendance.day.view") && { href: "/attendance/policies", icon: "rule", label: "Leave rules", about: "Approval steps, sandwich rule and punches on leave days (in each policy set)" },
        can("employee.view", "org.settings.edit") && { href: "/org/settings", icon: "event_repeat", label: "Leave year", about: "The month the leave year starts (Employee settings)" },
      ],
    },
    {
      title: "Users & access",
      tiles: [
        can("access.role.assign") && { href: "/access/users", icon: "manage_accounts", label: "Users", about: "Who can sign in, and their roles", n: activeUsers },
        can("access.role.edit", "access.role.assign") && { href: "/access/roles", icon: "admin_panel_settings", label: "Roles & permissions", about: "What each role may do", n: active(roles.data) },
        can("audit.view") && { href: "/audit", icon: "manage_history", label: "Audit log", about: "Who changed what, and when" },
      ],
    },
    {
      title: "Personal",
      tiles: [{ href: "/settings/appearance", icon: "palette", label: "Appearance", about: "Light or dark and the colour theme, for everyone" }],
    },
  ];

  const needle = q.trim().toLowerCase();
  const shown = groupsOf
    .map((g) => ({ ...g, tiles: (g.tiles.filter(Boolean) as T[]).filter((t) => !needle || `${t.label} ${t.about} ${g.title}`.toLowerCase().includes(needle)) }))
    .filter((g) => g.tiles.length);
  // Small groups share a row (up to six tiles), so every row spans the page with tiles of one width.
  const rows: (typeof shown)[] = [];
  for (const g of shown) {
    const last = rows[rows.length - 1];
    if (last && last.reduce((n, x) => n + x.tiles.length, 0) + g.tiles.length <= 6) last.push(g);
    else rows.push([g]);
  }

  return (
    <>
      <PageHead title="Settings" />
      <div className="stack">
        <div className="card set-org">
          <span className="set-org-mark">{initials(access.org.name)}</span>
          <div className="set-org-name">
            <b>{access.org.name}</b>
            <span className="muted small">Organisation code {access.org.short_code}</span>
          </div>
          {activeUsers !== undefined && (
            <Link href="/access/users" className="set-org-stat">
              <span className="muted small">Users</span>
              <b>{activeUsers}</b>
            </Link>
          )}
          <div className="set-org-me">
            <Icon name="account_circle" fill size={32} />
            <span>
              <b>{access.user.name}</b>
              <span className="muted small">{myRoles.length ? myRoles.join(", ") : access.user.email ?? ""}</span>
            </span>
          </div>
        </div>

        <label className="set-search">
          <Icon name="search" />
          <input type="search" placeholder="Search settings" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search settings" />
        </label>

        {rows.map((row) => (
          <div key={row.map((g) => g.title).join()} className="svc-row">
            {row.map((g) => (
              <section key={g.title} style={{ "--n": g.tiles.length } as React.CSSProperties}>
                <h2 className="set-head">{g.title}</h2>
                <div className="svc-grid">{g.tiles.map((t) => <Tile key={t.href} {...t} />)}</div>
              </section>
            ))}
          </div>
        ))}
        {shown.length === 0 && <p className="muted">No settings match “{q}”.</p>}
      </div>
    </>
  );
}
