import { ReactNode } from "react";
import { Code, fmtDate, Pill } from "@/components/ui";

/** Report cells: column labels and how each column's values show. Shared by Attendance reports and Settings history. */
const LABEL: Record<string, string> = {
  work_date: "Date", employee_code: "Code", full_name: "Employee", first_in: "First in", last_out: "Last out", net_minutes: "Worked",
  late_minutes: "Late", early_minutes: "Early", late_marks: "Late marks", early_marks: "Early marks", deduction_days: "Days deducted",
  category: "Type", shift_start: "Shift start", shift_end: "Shift end", absent_streak: "Absent in a row",
  punched_at: "Punched at", unpaid_minutes: "Unpaid time", worked_minutes: "Hours worked", fence_distance_m: "Distance from fence", valid_from: "From", valid_to: "To", decided_by: "Decided by", created_at: "Made at", at: "At",
};
export const label = (c: string) => LABEL[c] ?? c.charAt(0).toUpperCase() + c.slice(1).replace(/_/g, " ");

// In and out times come as HH:MM in the branch's zone; audit times are instants, shown in the browser's zone.
const stamp = (v: string) => (v.length <= 16 ? `${fmtDate(v.slice(0, 10))} ${v.slice(11)}` : new Date(v).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", hour12: false }));
const hours = (m: number) => (m ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} m` : "—");
// A flag can come more than once for a day (one per punch): show each once.
const tags = (s: string) => (s ? <span className="row" style={{ gap: 4, flexWrap: "wrap" }}>{[...new Set(s.split(/,\s*/).filter(Boolean))].map((f) => <Pill key={f} value={f} />)}</span> : "—");

/** One cell, formatted by its column. */
export function show(c: string, v: unknown): ReactNode {
  if (v == null || v === "") return <span className="muted">—</span>;
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (c.endsWith("_minutes")) return hours(Number(v));
  if (c === "punched_at" || c === "created_at" || c === "at") return stamp(String(v));
  if (c === "work_date" || c === "date" || c.startsWith("valid_")) return fmtDate(String(v));
  if (c === "status" || c === "state" || c === "review" || c === "category") return <Pill value={String(v)} />;
  if (c === "flags" || c === "issues") return tags(String(v));
  if (c === "absent_streak") return `${v} ${Number(v) === 1 ? "day" : "days"}`;
  if (c === "employee_code") return <Code>{String(v)}</Code>;
  if (c === "fence_distance_m") return `${v} m`;
  if (Array.isArray(v)) return v.map((x) => (typeof x === "object" && x ? (x as any).state ?? JSON.stringify(x) : String(x))).join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

