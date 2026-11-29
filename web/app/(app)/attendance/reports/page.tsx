"use client";
import { ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, Card, Code, ErrorBox, Field, fmtDate, Icon, PageHead, Pill, Select, Table, Tabs, TabTools } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { today, useApi, useCan } from "@/lib/hooks";
import { useBranches, useList, usePayrollGroups } from "@/lib/lookups";
import { addDays, EmployeePicker } from "../_shared";

type Code = "r1" | "r2" | "r3" | "r4" | "r5" | "branch_days" | "r13" | "r23" | "r26";
const REPORTS: { value: Code; label: string; about: string }[] = [
  { value: "r1", label: "Daily attendance", about: "One row per employee per day: shift, status, first in, last out, hours worked, late and early minutes, flags." },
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
  if (c === "status" || c === "state" || c === "review") return <Pill value={String(v)} />;
  if (c === "flags") return tags(String(v));
  if (c === "employee_code") return <Code>{String(v)}</Code>;
  if (c === "fence_distance_m") return `${v} m`;
  if (Array.isArray(v)) return v.map((x) => (typeof x === "object" && x ? (x as any).state ?? JSON.stringify(x) : String(x))).join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

const MARK: Record<string, string> = { P: "good", HD: "warn", A: "bad", "A?": "bad", WO: "", H: "" };
const COUNTS: [string, string[]][] = [["Present", ["P"]], ["Half", ["HD"]], ["Absent", ["A", "A?"]], ["Off", ["WO", "H"]]];

export default function Reports() {
  const can = useCan();
  const branches = useBranches();
  const [code, setCode] = useState<Code>("r1");
  const [from, setFrom] = useState(addDays(today(), -6));
  const [to, setTo] = useState(today());
  const departments = useList("departments");
  const groups = usePayrollGroups();
  const [branch, setBranch] = useState("");
  const [dept, setDept] = useState("");
  const [group, setGroup] = useState("");
  const [emp, setEmp] = useState("");
  const query = { from, to, branch_id: branch, department_id: dept, payroll_group_id: group, employee_id: emp };
  const rep = useApi<{ columns: string[]; rows: Record<string, unknown>[] }>(`/attendance/reports/${code.replace("_", "-")}`, query);
  const [exporting, setExporting] = useState(false);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const down = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    document.addEventListener("mousedown", down);
    return () => document.removeEventListener("mousedown", down);
  }, [menu]);
  const [exportError, setExportError] = useState<ApiError | null>(null);
  const about = REPORTS.find((r) => r.value === code)!;

  // P3: small exports come back ready; larger ones are built in the background, so wait for them.
  const exportFile = async (format: "xlsx" | "csv") => {
    setMenu(false);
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
      : columns.map((c) => ({ h: label(c), c: (r: Record<string, unknown>) => show(c, r[c]), right: /_(minutes|marks|days|hours|offs)$|^(holidays|adjustments)$/.test(c) }));

  return (
    <>
      <PageHead title="Attendance reports">
        {can("report.export") && (
          <div className="menu-wrap" ref={menuRef}>
            <Button icon="download" disabled={exporting || !rep.data} onClick={() => setMenu(!menu)} aria-expanded={menu}>{exporting ? "Preparing…" : "Export"}</Button>
            {menu && (
              <div className="card menu" style={{ width: 200 }}>
                <button className="menu-item" onClick={() => exportFile("xlsx")}><Icon name="table_view" /> Excel (.xlsx)</button>
                <button className="menu-item" onClick={() => exportFile("csv")}><Icon name="csv" /> CSV (.csv)</button>
                {/* shortcut: PDF is the browser's print → Save as PDF, not audited like the file exports; build it on the server if PDFs must be audited. */}
                <button className="menu-item" onClick={() => { setMenu(false); window.print(); }}><Icon name="picture_as_pdf" /> PDF (print)</button>
              </div>
            )}
          </div>
        )}
      </PageHead>
      <div className="stack">
        <Tabs value={code} onChange={setCode} tabs={REPORTS} />
        <p className="muted small" style={{ margin: 0 }}>{about.about}</p>
        <TabTools>
          <Field label="From"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To (≤ 62 days)"><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          <Field label="Branch"><Select value={branch} onChange={setBranch} options={branches.options} placeholder="All in scope" /></Field>
          {code !== "r26" && (
            <>
              <Field label="Department"><Select value={dept} onChange={setDept} options={departments.options} placeholder="All" /></Field>
              <Field label="Payroll group"><Select value={group} onChange={setGroup} options={groups.options} placeholder="All" /></Field>
              <EmployeePicker value={emp} onChange={setEmp} placeholder="All" />
            </>
          )}
        </TabTools>
        <ErrorBox error={rep.error || exportError} />
        <Card pad={false}>
          <Table rows={rep.error ? [] : rep.data?.rows} empty="Nothing in this range." cols={cols} exports={false} />
        </Card>
        {rep.data && <span className="muted small">{rep.data.rows.length} rows</span>}
      </div>
      {/* Print view: every row (the screen table shows one page), plain, without the app around it. */}
      {rep.data &&
        createPortal(
          <div className="print-only">
            <h1>{about.label}</h1>
            <p>{fmtDate(from)} – {fmtDate(to)} · {rep.data.rows.length} rows · printed {new Date().toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</p>
            <table>
              <thead><tr>{cols.map((c) => <th key={c.h} style={{ textAlign: "right" in c && c.right ? "right" : undefined }}>{c.h}</th>)}</tr></thead>
              <tbody>
                {rep.data.rows.map((r, i) => (
                  <tr key={i}>{cols.map((c) => <td key={c.h} style={{ textAlign: "right" in c && c.right ? "right" : undefined }}>{c.c(r)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>,
          document.body,
        )}
    </>
  );
}
