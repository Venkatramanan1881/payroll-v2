"use client";
import { useApi, useCan } from "./hooks";
import type { Opt } from "@/components/ui";

type Item = { id: string; code?: string; short_code?: string; name?: string; state?: string; department_id?: string | null };

const label = (i: Item) => [i.short_code ?? i.code, i.name].filter(Boolean).join(" · ");

/** Where break templates are set (OR setting break_scope): one list for the organisation, or per branch. */
export type BreakScope = "organisation" | "branch";
export const SHIFT_TYPES = ["fixed", "flexible", "flexible_core", "split"];
export const BREAK_TYPES = ["fixed", "flexible", "templates"];
type OrShift = { break_scope?: BreakScope; shift_types?: string[]; break_types?: string[] };

/**
 * The shift settings in the OR group: where breaks are set, and which shift and break types the organisation uses
 * (all of them until the settings load, or when the user can't read them; the server still checks).
 */
export function useShiftSettings(): { scope: BreakScope; shiftTypes: string[]; breakTypes: string[]; loading: boolean } {
  const can = useCan();
  const r = useApi<{ groups: { OR: OrShift } }>(can("employee.view", "org.settings.edit") ? "/org/settings" : null);
  const or = r.data?.groups.OR;
  return { scope: or?.break_scope ?? "organisation", shiftTypes: or?.shift_types ?? SHIFT_TYPES, breakTypes: or?.break_types ?? BREAK_TYPES, loading: r.loading };
}
export const useBreakScope = () => useShiftSettings();

/** Active branches as select options. */
export function useBranches() {
  const r = useApi<{ items: Item[] }>("/org/branches", { state: "active" });
  return { ...r, options: (r.data?.items ?? []).map((i) => ({ value: i.id, label: label(i) })) as Opt[] };
}

export type ListName = "departments" | "designations" | "categories" | "employee-types" | "exit-reasons";

/** Active items of one organisation list as select options. */
export function useList(list: ListName) {
  const r = useApi<{ items: Item[] }>(`/org/lists/${list}`, { state: "active" });
  // Departments and designations go by name alone (their codes are made for the server, not shown).
  const byName = list === "departments" || list === "designations";
  return { ...r, options: (r.data?.items ?? []).map((i) => ({ value: i.id, label: byName ? i.name ?? label(i) : label(i) })) as Opt[] };
}

export function useContractors() {
  const r = useApi<{ items: Item[] }>("/org/contractors", { state: "active" });
  return { ...r, options: (r.data?.items ?? []).map((i) => ({ value: i.id, label: label(i) })) as Opt[] };
}

export function usePayrollGroups() {
  const r = useApi<{ items: Item[] }>("/org/payroll-groups");
  return { ...r, options: (r.data?.items ?? []).filter((i) => i.state !== "inactive").map((i) => ({ value: i.id, label: i.name ?? i.id })) as Opt[] };
}

export function useShifts() {
  const r = useApi<{ items: Item[] }>("/attendance/shifts", { state: "active" });
  return { ...r, options: (r.data?.items ?? []).map((i) => ({ value: i.id, label: label(i) })) as Opt[] };
}

/** Employees matching q, as options (first page only); `filters` narrow the list (e.g. department_id). */
export function useEmployeeOptions(q?: string, filters?: Record<string, string | undefined>) {
  const r = useApi<{ items: { id: string; employee_code: string; full_name: string }[] }>("/employees", { q, limit: 50, ...filters });
  return { ...r, options: (r.data?.items ?? []).map((e) => ({ value: e.id, label: `${e.employee_code} · ${e.full_name}` })) as Opt[] };
}
