"use client";
import { useEffect, useState } from "react";
import { api, cache } from "./api";

/** The employee list's rows, as far as the counts and the master need them. */
export type EmployeeRow = { id: string; employee_code: string; full_name: string; mobile: string; status: string; master_branch: any; department: any; designation: any; payroll_group: any; portal_access: string; has_email?: boolean };
export const ALL_EMPLOYEES = "employees:all";

/** Every employee, 200 a page; onPage sees the list grow. Cached for the master and the counts. */
export async function loadAllEmployees(onPage?: (rows: EmployeeRow[], more: boolean) => void, live = () => true) {
  let all: EmployeeRow[] = [];
  let cursor: string | undefined;
  do {
    const r = await api<{ items: EmployeeRow[]; next_cursor: string | null }>("/employees", { query: { limit: 200, cursor } });
    if (!live()) return all;
    all = [...all, ...r.items];
    cursor = r.next_cursor ?? undefined;
    onPage?.(all, !!cursor);
  } while (cursor);
  cache.set(ALL_EMPLOYEES, all);
  return all;
}

/**
 * Employees (not exited) per department, designation or branch id. Starts from the cached list, then refreshes.
 * shortcut: counted in the browser from the employee list; move to a server count if lists grow past a few thousand.
 */
export function useEmployeeCounts(field: "department" | "designation" | "master_branch") {
  const count = (rows: EmployeeRow[]) => {
    const m = new Map<string, number>();
    for (const r of rows) if (r.status !== "exited" && r[field]?.id) m.set(r[field].id, (m.get(r[field].id) ?? 0) + 1);
    return m;
  };
  const [counts, setCounts] = useState<Map<string, number> | null>(() => {
    const c = cache.get(ALL_EMPLOYEES) as EmployeeRow[] | undefined;
    return c ? count(c) : null;
  });
  useEffect(() => {
    let live = true;
    loadAllEmployees(undefined, () => live).then((rows) => live && setCounts(count(rows))).catch(() => {});
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [field]);
  return counts;
}
