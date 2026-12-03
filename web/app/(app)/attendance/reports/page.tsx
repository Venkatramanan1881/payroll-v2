"use client";
import { ReactNode, Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button, Card, Code, CountCards, ErrorBox, Field, fmtDate, PageHead, Pill, Table, Tabs, TabTools } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { today, useApi, useCan } from "@/lib/hooks";
import { addDays } from "../_shared";
import { AttendanceLog } from "../days/AttendanceLog";

type Code = "r1" | "absentees" | "r2" | "r3" | "r4" | "r5" | "branch_days" | "r13" | "r23" | "r26";
const REPORTS: { value: Code; label: string; about: string }[] = [
  { value: "r1", label: "Daily attendance", about: "One row per employee per day: shift, status, first in, last out, hours worked, late and early minutes, flags." },
  { value: "absentees", label: "Absentees & irregular", about: "Who was absent on the day, then who came late, left early, missed a punch, worked a half day or has another irregularity. \"Absent in a row\" counts absences up to the day; weekly offs and holidays don't break it." },
  { value: "r2", label: "Monthly register", about: "Each employee's status for every day in the range, with totals. P present · HD half day · A absent · A? absent, still open · WO weekly off · H holiday." },
  { value: "r3", label: "Late and early", about: "Late and early marks and minutes per employee, and the days deducted for them." },
  { value: "r4", label: "Missed punches", about: "Days with a missing in or out punch, whether the day is finalised, and any regularisation requests for it." },
  { value: "r5", label: "Exceptions", about: "Punches that were flagged (location, accuracy, late sync, device) and where their review stands." },
  { value: "branch_days", label: "Days by branch", about: "Days and hours each employee worked at each branch, from where they punched. A day split across branches is shared by the time spent at each." },
  { value: "r13", label: "Payroll input", about: "Per employee for the range: payable days (present, half days, weekly offs, paid holidays), deductions, late and early, unpaid time and adjustments. Provisional until periods can be locked." },
  { value: "r23", label: "Adjustments", about: "Manual punches, corrections and overrides made on days, with who made them and why." },
  { value: "r26", label: "Settings history", about: "Policy set versions and assignments over time: what changed, from when, who asked and who approved." },
];

const LABEL: Record<string, string> = {
  work_date: "Date", employee_code: "Code", full_name: "Employee", first_in: "First in", last_out: "Last out", net_minutes: "Worked",
  late_minutes: "Late", early_minutes: "Early", late_marks: "Late marks", early_marks: "Early marks", deduction_days: "Days deducted",
  category: "Type", shift_start: "Shift start", shift_end: "Shift end", absent_streak: "Absent in a row",
  punched_at: "Punched at", unpaid_minutes: "Unpaid time", worked_minutes: "Hours worked", fence_distance_m: "Distance from fence", valid_from: "From", valid_to: "To", decided_by: "Decided by", created_at: "Made at", at: "At",
};
const label = (c: string) => LABEL[c] ?? c.charAt(0).toUpperCase() + c.slice(1).replace(/_/g, " ");

// In and out times come as HH:MM in the branch's zone; audit times are instants, shown in the browser's zone.
const stamp = (v: string) => (v.length <= 16 ? `${fmtDate(v.slice(0, 10))} ${v.slice(11)}` : new Date(v).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", hour12: false }));
const hours = (m: number) => (m ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} m` : "—");
const tags = (s: string) => (s ? <span className="row" style={{ gap: 4, flexWrap: "wrap" }}>{s.split(/,\s*/).map((f) => <Pill key={f} value={f} />)}</span> : "—");

/** One cell, formatted by its column. */
function show(c: string, v: unknown): ReactNode {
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

const MARK: Record<string, string> = { P: "good", HD: "warn", A: "bad", "A?": "bad", WO: "", H: "" };
const COUNTS: [string, string[]][] = [["Present", ["P"]], ["Half", ["HD"]], ["Absent", ["A", "A?"]], ["Off", ["WO", "H"]]];

/** Absentees & irregular: the day's counts, one card per issue (an employee can appear under several). */
const ISSUE_CARDS: [string, (issues: string[]) => boolean][] = [
  ["Absent", (i) => i.includes("Absent") || i.includes("Absent (day still open)")],
  ["Late in", (i) => i.includes("Late in")],
  ["Left early", (i) => i.includes("Left early")],
  ["Missed punch", (i) => i.includes("Missed punch")],
  ["Half day", (i) => i.includes("Half day")],
  ["Other", (i) => i.some((x) => ["Unpaid time", "Shift not detected", "No roster", "Flagged punch"].includes(x))],
];

/** useSearchParams needs a Suspense boundary for the production build. */
export default function ReportsPage() {
  return <Suspense><Reports /></Suspense>;
}

function Reports() {
  const can = useCan();
  const asked = useSearchParams().get("report");
  const [code, setCode] = useState<Code>(REPORTS.some((r) => r.value === asked) ? (asked as Code) : "r1");
  const [from, setFrom] = useState(addDays(today(), -6));
  const [to, setTo] = useState(today());
  const [day, setDay] = useState(today());
  const daily = code === "absentees";
  // Branch, department and employee are column filters on the table; the server only needs the period.
  const query = daily ? { from: day, to: day } : { from, to };
  const rep = useApi<{ columns: string[]; rows: Record<string, unknown>[] }>(`/attendance/reports/${code.replace("_", "-")}`, query);
  const [exporting, setExporting] = useState(false);
  const [log, setLog] = useState<Record<string, unknown> | null>(null);
  const [exportError, setExportError] = useState<ApiError | null>(null);
  const about = REPORTS.find((r) => r.value === code)!;

  // P3: small exports come back ready; larger ones are built in the background, so wait for them.
  const exportFile = async (format: "xlsx" | "csv") => {
    setExporting(true);
    setExportError(null);
    try {
      let job = await api<{ export_id: string; state: string; download_url: string | null; error: string | null }>("/exports", {
        body: { report_code: code, format, parameters: Object.fromEntries(Object.entries(query).filter(([, v]) => v)) },
      });
      for (let i = 0; !job.download_url && job.state !== "failed" && i < 60; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        job = await api(`/exports/${job.export_id}`);
      }
      if (job.download_url) window.location.href = job.download_url;
      else setExportError(new ApiError(500, "export_failed", "Export didn't finish", job.error ?? "Try again in a minute"));
    } catch (e) {
      setExportError(e as ApiError);
    } finally {
      setExporting(false);
    }
  };

  const columns = rep.data?.columns ?? [];
  const dateCols = code === "r2" ? columns.filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c)) : [];
  const cols =
    code === "r2"
      ? [
          { h: "Code", c: (r: Record<string, unknown>) => show("employee_code", r.employee_code) },
          { h: "Employee", c: (r: Record<string, unknown>) => String(r.full_name ?? "") },
          ...COUNTS.map(([h, keys]) => ({ h, right: true, c: (r: Record<string, unknown>) => dateCols.filter((d) => keys.includes(String(r[d]))).length })),
          ...dateCols.map((d) => ({
            h: `${new Date(d + "T00:00:00").toLocaleDateString("en-IN", { weekday: "narrow" })} ${d.slice(8)}`,
            c: (r: Record<string, unknown>) => <span className={`mark ${MARK[String(r[d])] ?? ""}`}>{(r[d] as string) ?? "·"}</span>,
          })),
        ]
      : columns.map((c) => ({
          h: label(c),
          // Daily attendance: the worked time opens that day's attendance log.
          c: (r: Record<string, unknown>) => ((code === "r1" || daily) && c === "net_minutes" && r.employee_id ? <button className="btn link" style={{ textDecoration: "underline" }} title="Open attendance log" onClick={() => setLog(r)}>{show(c, r[c])}</button> : show(c, r[c])),
          right: /_(minutes|marks|days|hours|offs)$|^(holidays|adjustments)$/.test(c) }));

  return (
    <>
      <PageHead title="Attendance reports">
        {/* CSV and PDF come from the table (filtered or all rows); Excel is the server export of the whole period. */}
        {can("report.export") && <Button icon="table_view" disabled={exporting || !rep.data} onClick={() => exportFile("xlsx")}>{exporting ? "Preparing…" : "Excel"}</Button>}
      </PageHead>
      <div className="stack">
        <Tabs value={code} onChange={setCode} tabs={REPORTS} />
        <p className="muted small" style={{ margin: 0 }}>{about.about}</p>
        <TabTools>
          {daily ? (
            <>
              <Button icon="chevron_left" onClick={() => setDay(addDays(day, -1))}>Previous day</Button>
              <Field label="Date"><input type="date" value={day} max={today()} onChange={(e) => e.target.value && setDay(e.target.value)} /></Field>
              <Button icon="chevron_right" disabled={day >= today()} onClick={() => setDay(addDays(day, 1))}>Next day</Button>
              {day !== today() && <Button onClick={() => setDay(today())}>Today</Button>}
            </>
          ) : (
            <>
              <Field label="From"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
              <Field label="To (≤ 62 days)"><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
            </>
          )}
        </TabTools>
        <ErrorBox error={rep.error || exportError} />
        {daily && rep.data && !rep.error && (
          <CountCards
            title={fmtDate(day)}
            items={ISSUE_CARDS.map(([label, has]) => ({
              label,
              // While another day loads, the previous day's counts must not show under the new date.
              value: rep.loading ? "…" : rep.data!.rows.filter((r) => has(String(r.issues ?? "").split(", "))).length,
            }))}
          />
        )}
        <Card pad={false}>
          <Table
            key={code}
            rows={rep.error ? [] : daily && rep.loading ? undefined : rep.data?.rows}
            empty={daily ? "No absentees or irregular attendance on this day." : "Nothing in this range."}
            cols={cols}
            name={daily ? `${about.label} ${day}` : `${about.label} ${from} to ${to}`}
            exports={can("report.export")}
          />
        </Card>
      </div>
      {log && (
        <AttendanceLog
          employee={{ id: String(log.employee_id), employee_code: String(log.employee_code), full_name: String(log.full_name) }}
          date={String(log.work_date)}
          onClose={() => setLog(null)}
          onChanged={rep.reload}
        />
      )}
    </>
  );
}
