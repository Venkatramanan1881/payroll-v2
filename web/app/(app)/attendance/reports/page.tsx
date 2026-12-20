"use client";
import { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button, Card, ErrorBox, fmtDate, PageHead, Select, Table, Tabs, TabTools } from "@/components/ui";
import { AttendanceList, ListItem } from "../exceptions/DailyList";
import { label, show } from "./_format";
import { DateRange } from "@/components/DateRange";
import { api, ApiError } from "@/lib/api";
import { today, useApi, useCan } from "@/lib/hooks";
import { AttendanceLog } from "../days/AttendanceLog";

type Code = "r1" | "r2";
const REPORTS: { value: Code; label: string; about: string }[] = [
  { value: "r1", label: "Daily attendance", about: "One row per employee per day: shift, status, first in, last out, hours worked, late and early minutes, flags." },
  { value: "r2", label: "Monthly register", about: "Each employee's status for every day in the range, with totals. P present · HD half day · A absent · A? absent, still open · WO weekly off · H holiday." },
];

// Fixed widths where text would otherwise break mid-word; the other columns get room for their name (headWidth).
const WIDTH: Record<string, string> = { work_date: "108px", employee_code: "130px", full_name: "13%", status: "120px", flags: "12%" };
/** The narrowest each WIDTH column may get (the % ones included), to work out the table's minimum width. */
const MIN_PX: Record<string, number> = { work_date: 108, employee_code: 130, full_name: 150, status: 120, flags: 120 };
/** A column wide enough for its name on one line, plus the sort arrow, the filter and padding (12px bold ≈ 7.5px a letter). */
const headWidth = (c: string) => Math.max(88, Math.ceil(label(c).length * 7.5) + 60);
const MARK: Record<string, string> = { P: "good", HD: "warn", A: "bad", "A?": "bad", WO: "", H: "" };
const COUNTS: [string, string[]][] = [["Present", ["P"]], ["Half", ["HD"]], ["Absent", ["A", "A?"]], ["Off", ["WO", "H"]]];

type Row = Record<string, unknown>;
/** A Daily attendance row as an item of the daily attendance list (the fields the daily review gives it). */
const toItem = (r: Row): ListItem => ({
  employee: { id: String(r.employee_id), employee_code: String(r.employee_code ?? ""), full_name: String(r.full_name ?? "") },
  employee_id: String(r.employee_id), work_date: String(r.work_date), kind: (r.kind as ListItem["kind"]) ?? "other",
  branch: { id: String(r.branch_id ?? ""), name: String(r.branch_name ?? r.branch ?? ""), short_code: String(r.branch ?? "") },
  department: (r.department as string) ?? null,
  shift: r.shift ? { code: String(r.shift), start: (r.shift_start as string) ?? undefined, end: (r.shift_end as string) ?? undefined } : null,
  first_in: (r.first_in as string) ?? null, last_out: (r.last_out as string) ?? null,
  late_minutes: Number(r.late_minutes ?? 0), early_minutes: Number(r.early_minutes ?? 0),
  late_mark: !!r.late_mark, early_mark: !!r.early_mark, flags: (r.flag_list as string[]) ?? [],
});
const outcomes = new WeakMap<ListItem, string>();

/** Where each report opens: daily attendance on today, the register on this month so far. */
const period = (c: Code): [string, string] => (c === "r2" ? [today().slice(0, 8) + "01", today()] : [today(), today()]);

export default function ReportsPage() {
  return <Suspense><Reports /></Suspense>;
}

function Reports() {
  const can = useCan();
  const asked = useSearchParams().get("report");
  const [code, setCode] = useState<Code>(REPORTS.some((r) => r.value === asked) ? (asked as Code) : "r1");
  // The period the table shows; the picker's choice (draft) applies on Search.
  const [[from, to], setPeriod] = useState(() => period(code));
  const [draft, setDraft] = useState<[string, string]>([from, to]);
  const pickReport = (c: Code) => { const p = period(c); setCode(c); setPeriod(p); setDraft(p); };
  // Branch, department and employee are column filters on the table; the server only needs the period.
  const query = { from, to };
  const rep = useApi<{ columns: string[]; rows: Record<string, unknown>[] }>(`/attendance/reports/${code}`, query);
  const [exporting, setExporting] = useState(false);
  const [log, setLog] = useState<Record<string, unknown> | null>(null);
  const [exportError, setExportError] = useState<ApiError | null>(null);
  const about = REPORTS.find((r) => r.value === code)!;
  // Daily attendance as a table, or as the daily list (as on the daily review) for one day of the period.
  const [view, setView] = useState<"table" | "list">("table");
  const days = useMemo(() => [...new Set((rep.data?.rows ?? []).map((r) => String(r.work_date)))].sort().reverse(), [rep.data]);
  const [day, setDay] = useState("");
  const listDay = days.includes(day) ? day : days[0] ?? to;
  const items = useMemo(() => {
    if (code !== "r1" || !rep.data) return undefined;
    return rep.data.rows.filter((r) => String(r.work_date) === listDay).map((r) => {
      const i = toItem(r);
      outcomes.set(i, String(r.outcome ?? ""));
      return i;
    });
  }, [code, rep.data, listDay]);

  // P3: small exports come back ready (or the same export saved earlier today); larger or queued ones are built in
  // the background, one at a time, so wait up to 5 minutes.
  const exportFile = async (format: "xlsx" | "csv") => {
    setExporting(true);
    setExportError(null);
    try {
      let job = await api<{ export_id: string; state: string; download_url: string | null; error: string | null }>("/exports", {
        body: { report_code: code, format, parameters: Object.fromEntries(Object.entries(query).filter(([, v]) => v)) },
      });
      for (let i = 0; !job.download_url && job.state !== "failed" && i < 150; i++) {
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
          { h: "Code", w: "130px", c: (r: Record<string, unknown>) => show("employee_code", r.employee_code) },
          { h: "Employee", w: "190px", c: (r: Record<string, unknown>) => String(r.full_name ?? "") },
          ...COUNTS.map(([h, keys]) => ({ h, w: "84px", right: true, c: (r: Record<string, unknown>) => dateCols.filter((d) => keys.includes(String(r[d]))).length })),
          ...dateCols.map((d) => ({
            h: d.slice(8),
            w: "38px",
            tight: true,
            c: (r: Record<string, unknown>) => <span className={`mark ${MARK[String(r[d])] ?? ""}`}>{(r[d] as string) ?? "·"}</span>,
          })),
        ]
      : columns.map((c) => ({
          h: label(c),
          w: WIDTH[c] ?? `${headWidth(c)}px`,
          // Daily attendance: the worked time opens that day's attendance log.
          c: (r: Record<string, unknown>) => (code === "r1" && c === "net_minutes" && r.employee_id ? <button className="btn link" style={{ textDecoration: "underline" }} title="Open attendance log" onClick={() => setLog(r)}>{show(c, r[c])}</button> : show(c, r[c])),
          right: /_(minutes|marks|days|hours|offs)$|^(holidays|adjustments)$/.test(c) }));

  return (
    <>
      <PageHead title="Attendance reports">
        {/* CSV and PDF come from the table (filtered or all rows); Excel is the server export of the whole period. */}
        {can("report.export") && <Button icon="table_view" disabled={exporting || !rep.data} onClick={() => exportFile("xlsx")}>{exporting ? "Preparing…" : "Excel"}</Button>}
      </PageHead>
      <div className="stack">
        <Tabs value={code} onChange={pickReport} tabs={REPORTS} />
        <p className="muted small" style={{ margin: 0 }}>{about.about}</p>
        {code === "r1" && (
          <Tabs value={view} onChange={setView} tabs={[{ value: "table", label: "Table" }, { value: "list", label: "Attendance list" }]} />
        )}
        <TabTools>
          <DateRange from={draft[0]} to={draft[1]} max={today()} onChange={(a, b) => setDraft([a, b])} />
          <Button kind="main" icon="check" disabled={rep.loading} onClick={() => (draft[0] === from && draft[1] === to ? rep.reload() : setPeriod(draft))}>Submit</Button>
        </TabTools>
        <ErrorBox error={rep.error || exportError} />
        {code === "r1" && view === "list" ? (
          <AttendanceList
            date={listDay}
            items={rep.error ? [] : items}
            outcome={(i) => outcomes.get(i) ?? ""}
            about="Absentees, late check-ins, early check-outs and missed punches, by branch and department, as decided on the daily review. Days not reviewed yet use the suggested outcome."
            picker={days.length > 1 ? (
              <Select value={listDay} onChange={setDay} options={days.map((d) => ({ value: d, label: fmtDate(d) }))} style={{ width: 150 }} aria-label="Day" />
            ) : undefined}
          />
        ) : (
        <Card pad={false}>
          <Table
            key={code}
            rows={rep.error ? [] : rep.data?.rows}
            empty="Nothing in this range."
            cols={cols}
            name={`${about.label} ${from} to ${to}`}
            exports={can("report.export")}
            fit
            // The register keeps each day readable: past about three weeks the table scrolls sideways.
            // Other reports: every column's name, sort arrow and filter fit on one line; narrower screens scroll sideways.
            minWidth={code === "r2" ? 130 + 190 + 4 * 84 + dateCols.length * 38 : columns.reduce((n, c) => n + (MIN_PX[c] ?? headWidth(c)), 0)}
          />
        </Card>
        )}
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
