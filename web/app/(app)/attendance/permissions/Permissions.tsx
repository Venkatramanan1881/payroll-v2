"use client";
import { useMemo, useState } from "react";
import { Button, Card, ErrorBox, Field, fmtDate, fmtTime, Modal, Select, Table, TabTools, useDraft } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { today, useAction, useApi, useCan } from "@/lib/hooks";
import { EmployeePicker, toTime } from "../_shared";
import { useBranches } from "@/lib/lookups";
import { DateInput, MonthInput, TimeInput } from "@/components/DateTime";

type Used = {
  employee: { id: string; employee_code: string; full_name: string }; work_date: string; branch: { short_code: string; name: string };
  permission: { from: string; to: string; minutes?: number; by?: string }; late_minutes: number; early_minutes: number; left: number;
};

const GIVEN: Record<string, string> = { review: "Daily review", on_behalf: "Added on behalf", auto: "Automatic" };

// Permissions used in a month: given automatically for a late check-in or early check-out within the policy set's
// limit (PM-01 per month, PM-02 minutes each), chosen in the Daily review, or added here on the employee's behalf.
/** Permissions used in a month (Leave & holidays → Permissions). */
export function PermissionsView() {
  const branches = useBranches();
  const [f, setF] = useState({ month: today().slice(0, 7), branch_id: "" });
  // Filters apply on Submit.
  const dr = useDraft(f, setF);
  const list = useApi<{ items: Used[] }>("/attendance/permissions", f);
  const [view, setView] = useState<"employee" | "day">("employee");
  const can = useCan();
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState("");
  const people = useMemo(() => {
    const m = new Map<string, { employee: Used["employee"]; branch: string; days: Used[] }>();
    for (const u of list.data?.items ?? []) {
      const x = m.get(u.employee.id) ?? { employee: u.employee, branch: u.branch.name, days: [] };
      x.days.push(u);
      m.set(u.employee.id, x);
    }
    return [...m.values()];
  }, [list.data]);
  const mins = (u: Used) => u.permission.minutes ?? u.late_minutes + u.early_minutes;
  return (
    <>
      {can("attendance.regularisation.approve") && (
        <TabTools to="head-actions" className="row">
          <Button kind="main" icon="add" onClick={() => setAdding(true)}>Add permission</Button>
        </TabTools>
      )}
      {adding && <AddPermission onClose={() => setAdding(false)} onDone={(m) => { setAdding(false); setNote(m); list.reload(); setTimeout(list.reload, 4000); }} />}
      {note && <div className="note">{note}</div>}
      <TabTools>
        <Field label="Month"><MonthInput value={dr.draft.month} max={today().slice(0, 7)} onChange={(e) => dr.setDraft({ ...dr.draft, month: e.target.value })} /></Field>
        <Field label="Branch"><Select value={dr.draft.branch_id} onChange={(v) => dr.setDraft({ ...dr.draft, branch_id: v })} options={branches.options} placeholder="Any" /></Field>
        <Field label="View">
          <Select value={view} onChange={(v) => setView((v || "employee") as "employee" | "day")} options={[{ value: "employee", label: "By employee" }, { value: "day", label: "Every permission" }]} />
        </Field>
        {dr.submit}
      </TabTools>
      <ErrorBox error={list.error} />
      <Card pad={false}>
        {view === "employee" ? (
          <Table exports
            rows={list.data ? people : undefined}
            empty="No permissions used this month."
            cols={[
              { h: "Employee", c: (p) => <><span className="code">{p.employee.employee_code}</span> {p.employee.full_name}</> },
              { h: "Branch", c: (p) => p.branch },
              { h: "Used", right: true, c: (p) => p.days.length },
              { h: "Left", right: true, c: (p) => p.days[p.days.length - 1].left },
              { h: "Minutes", right: true, c: (p) => p.days.reduce((a, u) => a + mins(u), 0) },
              { h: "Days", c: (p) => <span className="small">{p.days.map((u) => fmtDate(u.work_date)).join(", ")}</span> },
            ]}
          />
        ) : (
          <Table exports
            rows={list.data?.items}
            empty="No permissions used this month."
            cols={[
              { h: "Date", c: (u) => fmtDate(u.work_date) },
              { h: "Employee", c: (u) => <><span className="code">{u.employee.employee_code}</span> {u.employee.full_name}</> },
              { h: "Branch", c: (u) => u.branch.name },
              { h: "For", c: (u) => [u.late_minutes > 0 && `Late ${u.late_minutes}m`, u.early_minutes > 0 && `Early ${u.early_minutes}m`].filter(Boolean).join(" · ") || "—" },
              { h: "Covers", c: (u) => `${fmtTime(u.permission.from)} – ${fmtTime(u.permission.to)}` },
              { h: "Minutes", right: true, c: (u) => mins(u) },
              { h: "Given", c: (u) => GIVEN[u.permission.by ?? "auto"] ?? "Automatic" },
              { h: "Left after", right: true, c: (u) => u.left },
            ]}
          />
        )}
      </Card>
    </>
  );
}

/**
 * A permission entered on an employee's behalf: the day and the time it covers. Saved as the day's review outcome
 * (POST /attendance/review with from/to), so it counts against the month's allowance like any other permission.
 */
function AddPermission({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const act = useAction();
  const [f, setF] = useState({ employee_id: "", work_date: today(), from: "", to: "", reason: "" });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const save = () =>
    act.run(async () => {
      const r = await api<{ saved: number; unchanged: number; failed: { message: string }[] }>("/attendance/review", {
        body: { items: [{ employee_id: f.employee_id, work_date: f.work_date, outcome: "permission", from: toTime(f.from), to: toTime(f.to), note: f.reason || null }] },
      });
      if (r.failed.length) throw new ApiError(422, "not_saved", "Not saved", r.failed[0].message);
      return r;
    }).then((r) => r && onDone("Permission added; the day is being recalculated."));
  const ready = f.employee_id && f.work_date && f.from && f.to && f.from !== f.to;
  return (
    <Modal open title="Add permission" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="main" icon="check" disabled={!ready || act.busy} onClick={save}>{act.busy ? "Saving…" : "Add permission"}</Button></>}>
      <div className="form-grid">
        <EmployeePicker value={f.employee_id} onChange={set("employee_id")} name="items[0].employee_id" error={act.error} />
        <Field label="Date"><DateInput value={f.work_date} max={today()} onChange={(e) => set("work_date")(e.target.value)} /></Field>
        <Field label="From"><TimeInput value={f.from} onChange={(e) => set("from")(e.target.value)} /></Field>
        <Field label="To"><TimeInput value={f.to} onChange={(e) => set("to")(e.target.value)} /></Field>
        <Field label="Reason" wide><textarea rows={2} value={f.reason} onChange={(e) => set("reason")(e.target.value)} placeholder="e.g. Hospital visit, informed the manager" /></Field>
      </div>
      <p className="muted small">Counts against the month's permission allowance. The day must already have attendance (today or earlier).</p>
      <ErrorBox error={act.error} fields={["items[0].employee_id"]} />
    </Modal>
  );
}
