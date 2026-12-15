"use client";
import { useState } from "react";
import { Button, Card, ErrorBox, Field, fmtDate, fmtTime, Modal, Select, Table, TabTools, useDraft } from "@/components/ui";
import { api } from "@/lib/api";
import { today, useAction, useApi, useCan } from "@/lib/hooks";
import { useBranches } from "@/lib/lookups";
import { addDays, Outcome, toTime } from "../_shared";
import { DateInput, TimeInput } from "@/components/DateTime";

type Change = {
  id: string; kind: Kind; work_date: string; at: string; reason: string; voided: boolean; by: string | null;
  employee: { id: string; employee_code: string; full_name: string }; branch: { short_code: string; name: string } | null;
  detail: Record<string, any>;
};
type Kind = "manual" | "override" | "regularisation" | "outage_fill" | "punch_change" | "day_correction";

const KIND: Record<Kind, { label: string; tone: string }> = {
  manual: { label: "Manual attendance", tone: "" },
  override: { label: "Override punches", tone: "warn" },
  regularisation: { label: "Regularisation", tone: "good" },
  outage_fill: { label: "Outage fill", tone: "" },
  punch_change: { label: "Punch correction", tone: "warn" },
  day_correction: { label: "Day correction", tone: "warn" },
};
const CHANGE: Record<string, string> = { exclude: "Punch excluded", include: "Punch counted again", move_date: "Punch moved", change_direction: "Direction changed" };

/** What changed, in words. */
function what(c: Change) {
  const d = c.detail;
  switch (c.kind) {
    case "punch_change":
      return `${CHANGE[d.change] ?? d.change}: ${d.direction} at ${d.time}${d.new_work_date ? ` → ${fmtDate(d.new_work_date)}` : ""}${d.new_direction ? ` → ${d.new_direction}` : ""}`;
    case "day_correction": {
      const f = { ...(d.fields ?? {}), ...(d.status ? { status: d.status } : {}), ...(d.net_minutes != null ? { net_minutes: d.net_minutes } : {}) };
      return Object.entries(f).map(([k, v]) => `${k.replace(/_/g, " ")} ${String(v).replace(/_/g, " ")}`).join(", ");
    }
    default:
      return [d.in && `In ${d.in}`, d.out && `Out ${d.out}`].filter(Boolean).join(" · ") + (c.kind === "override" ? " (replaces the day's punches)" : "");
  }
}

/** Every manual change to attendance, and a new manual entry (added to the punches, or overriding them).
 *  With `date` (and `branch`), one day's changes and no filters of its own (Daily review's "Manual changes"). */
export function ManualChanges({ date, branch }: { date?: string; branch?: string }) {
  const can = useCan();
  const branches = useBranches();
  const [own, setOwn] = useState({ from: addDays(today(), -30), to: today(), branch_id: "", kind: "" });
  // Filters apply on Submit.
  const dr = useDraft(own, setOwn);
  const setF = dr.setDraft;
  const f = date ? { ...own, from: date, to: date, branch_id: branch ?? "" } : own;
  const list = useApi<{ items: Change[] }>("/attendance/manual-changes", f);
  const [adding, setAdding] = useState(false);
  const [outcome, setOutcome] = useState<any>(null);
  const type = (
    <Field label="Type">
      <Select value={dr.draft.kind} onChange={(v) => setF({ ...dr.draft, kind: v })} placeholder="Any"
        options={(Object.keys(KIND) as Kind[]).map((k) => ({ value: k, label: KIND[k].label }))} />
    </Field>
  );
  return (
    <div className="stack">
      {date ? (
        <div className="spread">
          <span className="row">{type}{dr.submit}</span>
          {can("attendance.punch.manual") && <Button kind="main" icon="add" onClick={() => setAdding(true)}>Manual entry or override</Button>}
        </div>
      ) : (
        <TabTools>
          <Field label="From"><DateInput value={dr.draft.from} onChange={(e) => setF({ ...dr.draft, from: e.target.value })} /></Field>
          <Field label="To (≤ 62 days)"><DateInput value={dr.draft.to} onChange={(e) => setF({ ...dr.draft, to: e.target.value })} /></Field>
          <Field label="Branch"><Select value={dr.draft.branch_id} onChange={(v) => setF({ ...dr.draft, branch_id: v })} options={branches.options} placeholder="Any" /></Field>
          {type}
          {dr.submit}
          {can("attendance.punch.manual") && <Button kind="main" icon="add" onClick={() => setAdding(true)}>New entry</Button>}
        </TabTools>
      )}
      <Outcome value={outcome} />
      <ErrorBox error={list.error} />
      <Card pad={false}>
        <Table exports
          rows={list.data?.items}
          empty={date ? "No manual changes on this date." : "No manual changes in this range."}
          cols={[
            { h: "Date", c: (c) => fmtDate(c.work_date) },
            { h: "Employee", c: (c) => <><span className="code">{c.employee.employee_code}</span> {c.employee.full_name}</> },
            { h: "Branch", c: (c) => c.branch?.name ?? "—" },
            { h: "Type", c: (c) => <span className={`pill ${KIND[c.kind]?.tone ?? ""}`}>{KIND[c.kind]?.label ?? c.kind}</span> },
            { h: "Change", c: (c) => <span className={c.voided ? "muted" : undefined} style={c.voided ? { textDecoration: "line-through" } : undefined}>{what(c)}</span> },
            { h: "Reason", c: (c) => c.reason },
            { h: "By", c: (c) => <span className="small">{c.by ?? "—"}<br /><span className="muted">{fmtTime(c.at)}</span></span> },
            { h: "", c: (c) => c.voided && <span className="pill bad" title={c.detail.void_reason ?? undefined}>voided</span> },
          ]}
        />
      </Card>
      {adding && <NewEntry date={date} branch={branch} onClose={() => setAdding(false)} onDone={(o) => { setOutcome(o); setAdding(false); list.reload(); }} />}
    </div>
  );
}

type Row = { employee: { id: string; employee_code: string; full_name: string }; entries: { id: string; direction: string; local_time: string }[] };

// P8: one batch per branch and date; an out earlier than the in is the next morning (server rule).
function NewEntry({ date: day, branch: at, onClose, onDone }: { date?: string; branch?: string; onClose: () => void; onDone: (o: unknown) => void }) {
  const branches = useBranches();
  const [branch, setBranch] = useState(at ?? "");
  const [date, setDate] = useState(day ?? addDays(today(), -1));
  const [mode, setMode] = useState<"manual" | "override">("manual");
  const sheet = useApi<{ items: Row[] }>(branch ? "/attendance/manual-attendance/sheet" : null, { branch_id: branch, work_date: date });
  const [times, setTimes] = useState<Record<string, { in: string; out: string }>>({});
  const [reason, setReason] = useState("");
  const [q, setQ] = useState("");
  const act = useAction();
  const t = (id: string) => times[id] ?? { in: "", out: "" };
  const setT = (id: string, k: "in" | "out", v: string) => setTimes({ ...times, [id]: { ...t(id), [k]: v } });
  const entries = Object.entries(times)
    .filter(([, v]) => v.in || v.out)
    .map(([employee_id, v]) => ({ employee_id, in_time: toTime(v.in), out_time: toTime(v.out) }));
  const rows = sheet.data?.items.filter((r) => !q || `${r.employee.employee_code} ${r.employee.full_name}`.toLowerCase().includes(q.toLowerCase()));
  const submit = () =>
    act.run(() => api("/attendance/manual-attendance", { body: { branch_id: branch, work_date: date, reason, mode, entries } })).then((r) => r && onDone(r));
  return (
    <Modal open wide title="New manual attendance" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="main" disabled={!branch || !entries.length || act.busy} onClick={submit}>Save {entries.length || ""} {entries.length === 1 ? "entry" : "entries"}</Button></>}>
      <div className="stack">
        <div className="grid2">
          <Field label="Branch"><Select value={branch} onChange={(v) => { setBranch(v); setTimes({}); }} options={branches.options} placeholder="Choose…" /></Field>
          <Field label="Date"><DateInput value={date} max={today()} onChange={(e) => { setDate(e.target.value); setTimes({}); }} /></Field>
          <Field label="Type" wide>
            <div className="seg">
              <button type="button" className={`seg-opt${mode === "manual" ? " on" : ""}`} onClick={() => setMode("manual")}>Manual attendance</button>
              <button type="button" className={`seg-opt${mode === "override" ? " on bad" : ""}`} onClick={() => setMode("override")}>Override punches</button>
            </div>
            <span className="muted small">
              {mode === "manual"
                ? "Adds the in and out to what was punched (a device failure or a missed punch)."
                : "The day's punches stop counting and these times replace them. Earlier manual entries for the day are voided."}
            </span>
          </Field>
          <Field label="Reason" name="reason" error={act.error} wide><input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </div>
        <ErrorBox error={sheet.error ?? act.error} fields={["reason"]} />
        {branch ? (
          <>
            <input placeholder="Search employee" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 280 }} />
            <Table
              rows={rows}
              empty="No employees placed at this branch on this date."
              cols={[
                { h: "Employee", c: (r) => <><span className="code">{r.employee.employee_code}</span> {r.employee.full_name}</> },
                { h: "Already entered", c: (r) => r.entries.map((e) => `${e.direction} ${e.local_time?.slice(11, 16)}`).join(", ") || "—" },
                { h: "In", c: (r) => <TimeInput value={t(r.employee.id).in} onChange={(e) => setT(r.employee.id, "in", e.target.value)} style={{ width: 130 }} /> },
                { h: "Out", c: (r) => <TimeInput value={t(r.employee.id).out} onChange={(e) => setT(r.employee.id, "out", e.target.value)} style={{ width: 130 }} /> },
              ]}
            />
          </>
        ) : (
          <p className="muted">Choose a branch and date to list its employees.</p>
        )}
      </div>
    </Modal>
  );
}
