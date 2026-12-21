// Rail sections and their sub-pages. `perm`: shown when the user holds any of these (the server still checks).
/** hidden: reached from a page (e.g. a Settings tile), not listed in the top bar or the menus; still in search. */
/** self: a self-service ("My…") page, shown when the user has an employee context, whatever else their roles grant. */
export type NavPage = { href: string; label: string; icon: string; perm?: string[]; hidden?: boolean; self?: boolean };
export type NavSection = { key: string; label: string; icon: string; pages: NavPage[] };

export const NAV: NavSection[] = [
  // Self-service. Shown to anyone who is an employee; a manager or HR user who is also an employee sees it too.
  {
    key: "me",
    label: "Me",
    icon: "person",
    pages: [
      { href: "/portal", label: "My day", icon: "today", self: true },
      { href: "/portal/attendance", label: "My attendance", icon: "calendar_month", self: true },
      { href: "/portal/roster", label: "My roster", icon: "view_week", self: true },
      { href: "/portal/requests", label: "My requests", icon: "assignment", self: true },
      { href: "/portal/leave", label: "My leave", icon: "beach_access", self: true },
      { href: "/portal/holidays", label: "My holidays", icon: "event", self: true },
      { href: "/portal/profile", label: "My profile", icon: "person", self: true },
      { href: "/portal/notifications", label: "My notifications", icon: "notifications", self: true, hidden: true },
    ],
  },
  { key: "home", label: "Dashboard", icon: "space_dashboard", pages: [{ href: "/", label: "Overview", icon: "space_dashboard" }] },
  {
    key: "attendance",
    label: "Attendance",
    icon: "fingerprint",
    pages: [
      { href: "/attendance/days", label: "Daily attendance", icon: "today", perm: ["attendance.day.view"] },
      { href: "/attendance/exceptions", label: "Daily review", icon: "fact_check", perm: ["attendance.day.view"] },
      { href: "/attendance/shop", label: "Shop open & close", icon: "storefront", perm: ["attendance.shop.manage"] },
      { href: "/attendance/regularisations", label: "Regularisations", icon: "assignment_turned_in", perm: ["attendance.regularisation.approve", "attendance.regularisation.request"] },
      // Manual entries and overrides are a Daily review filter; attendance import is a button on Daily attendance.
      { href: "/attendance/manual", label: "Manual attendance", icon: "edit_calendar", perm: ["attendance.punch.manual"], hidden: true },
      { href: "/attendance/imports", label: "Attendance import", icon: "upload_file", perm: ["attendance.punch.import"], hidden: true },
      // Punches and punch reviews are reached from the Daily review's filters; the pages stay for search.
      { href: "/attendance/punches", label: "Punches", icon: "fingerprint", perm: ["attendance.punch.view"], hidden: true },
      { href: "/attendance/reviews", label: "Punch reviews", icon: "rule", perm: ["attendance.punch.review"], hidden: true },
      // shortcut: Waivers & outages hidden for now (page still at /attendance/waivers), add this line back when needed.
      // { href: "/attendance/waivers", label: "Waivers & outages", icon: "healing", perm: ["attendance.waiver.manage", "attendance.outage.regularise"] },
    ],
  },
  {
    key: "employees",
    label: "Employees",
    icon: "group",
    pages: [
      { href: "/employees", label: "Employee master", icon: "badge", perm: ["employee.view"] },
      // Also tiles on the Settings home.
      { href: "/org/departments", label: "Departments", icon: "corporate_fare", perm: ["employee.view", "org.lists.manage"] },
      { href: "/org/designations", label: "Designations", icon: "work", perm: ["employee.view", "org.lists.manage"] },
    ],
  },
  {
    key: "shifts",
    label: "Shifts & roster",
    icon: "work_history",
    pages: [
      { href: "/attendance/shifts", label: "Shifts", icon: "schedule", perm: ["attendance.roster.view", "attendance.shift.manage"] },
      { href: "/attendance/roster", label: "Roster", icon: "calendar_view_week", perm: ["attendance.roster.view"] },
      { href: "/attendance/shift-requests", label: "Shift requests", icon: "swap_horiz", perm: ["attendance.shift_swap.approve"] },
      { href: "/attendance/roster-import", label: "Roster import", icon: "upload_file", perm: ["attendance.roster.manage"] },
    ],
  },
  {
    key: "leave",
    label: "Leave & holidays",
    icon: "beach_access",
    pages: [
      { href: "/leave/requests", label: "Leave requests", icon: "assignment", perm: ["leave.approve", "leave.manage"] },
      { href: "/leave/permissions", label: "Permissions", icon: "more_time", perm: ["attendance.day.view"] },
      { href: "/leave/balances", label: "Leave balances", icon: "account_balance_wallet", perm: ["leave.approve", "leave.manage"] },
      { href: "/attendance/holidays", label: "Holidays", icon: "event", perm: ["attendance.roster.view", "attendance.calendar.manage", "attendance.optional_holiday.approve"] },
    ],
  },
  {
    key: "reports",
    label: "Reports",
    icon: "bar_chart",
    pages: [
      { href: "/attendance/reports", label: "Attendance reports", icon: "summarize", perm: ["report.r1", "report.r2", "report.r3", "report.r4", "report.r5"] },
    ],
  },
  // Shown at the bottom of the rail (components/Shell.tsx). Personal settings: no permission needed.
  // Shown at the bottom of the rail (components/Shell.tsx). The Settings home has a tile for each area, Organisation included.
  {
    key: "settings",
    label: "Settings",
    icon: "settings",
    pages: [
      { href: "/settings", label: "Overview", icon: "settings" },
      { href: "/settings/appearance", label: "Appearance", icon: "palette", hidden: true },
      { href: "/org/settings", label: "Employee settings", icon: "tune", perm: ["employee.view", "org.settings.edit"], hidden: true },
      { href: "/employees/imports", label: "Bulk import", icon: "upload_file", perm: ["employee.bulk_import"], hidden: true },
      { href: "/audit", label: "Audit log", icon: "history", perm: ["audit.view"], hidden: true },
      { href: "/org/backups", label: "Data backups", icon: "cloud_download", perm: ["org.backup.download"], hidden: true },
      // Organisation: tiles on the Settings home.
      { href: "/org/branches", label: "Branches", icon: "store", perm: ["employee.view", "org.branch.manage"], hidden: true },
      { href: "/org/lists", label: "Employee types, categories & exit reasons", icon: "category", perm: ["employee.view", "org.lists.manage"], hidden: true },
      { href: "/org/contractors", label: "Contractors", icon: "engineering", perm: ["employee.view", "org.contractor.manage"], hidden: true },
      { href: "/org/payroll-groups", label: "Payroll groups", icon: "groups", perm: ["employee.view", "org.payroll_group.manage"], hidden: true },
      { href: "/org/custom-fields", label: "Custom fields", icon: "dynamic_form", perm: ["employee.view", "employee.custom_fields.manage"], hidden: true },
      // Users & access: tiles on the Settings home.
      { href: "/access/users", label: "Users", icon: "manage_accounts", perm: ["access.role.assign"], hidden: true },
      { href: "/access/roles", label: "Roles & permissions", icon: "admin_panel_settings", perm: ["access.role.edit", "access.role.assign"], hidden: true },
      // Attendance: tiles on the Settings home.
      { href: "/attendance/breaks", label: "Break templates", icon: "free_breakfast", perm: ["attendance.shift.manage", "attendance.roster.view"], hidden: true },
      { href: "/attendance/policies", label: "Policy sets", icon: "policy", perm: ["attendance.policy.manage", "attendance.day.view"], hidden: true },
      { href: "/attendance/assignments", label: "Policy assignments", icon: "account_tree", perm: ["attendance.policy.manage"], hidden: true },
      { href: "/attendance/fences", label: "Geo-fences", icon: "location_on", perm: ["attendance.fence.manage"], hidden: true },
      { href: "/attendance/notifications", label: "Notifications", icon: "notifications_active", perm: ["notification.settings.manage"], hidden: true },
      // Leave: a tile on the Settings home.
      { href: "/leave/types", label: "Leave types", icon: "beach_access", perm: ["leave.manage", "leave.approve"], hidden: true },
      { href: "/attendance/settings-history", label: "Settings history", icon: "history", perm: ["attendance.policy.manage", "attendance.day.view"], hidden: true },
    ],
  },
];

/** The section and page a path belongs to (longest matching href wins). */
export function locate(path: string) {
  let best: { section: NavSection; page: NavPage } | null = null;
  for (const section of NAV)
    for (const page of section.pages) {
      const hit = page.href === "/" ? path === "/" : path === page.href || path.startsWith(page.href + "/");
      if (hit && (!best || page.href.length > best.page.href.length)) best = { section, page };
    }
  return best;
}
