"use client";
import Link from "next/link";
import { useState } from "react";
import { Button, Card, Code, ErrorBox, Field, fmtDate, Icon, Modal, PageHead, Pill, ReasonDialog, Select, Skeleton, Table, TabTools } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useApi, useCan } from "@/lib/hooks";

type Tpl = { id: string; code: string; name: string; paid: boolean; minutes: number; window_start: string | null; window_end: string | null; state: string; version: number; shifts: string[] };

type PolicySet = { id: string; name: string; is_default: boolean; state: string; active_version: { id: string; valid_from: string } | null };
type V = Record<string, any>;

const TYPE: Record<string, string> = {
  none: "No break",
  fixed_auto_deduct: "Fixed, deducted automatically",
  window: "Taken inside a window",
  flexible: "Any time",
  flexible_with_cap: "Any time, capped",
};
const EXCESS: Record<string, string> = { deduct: "Deducted from hours", early_minutes: "Counted as early minutes", permission: "Taken from permission balance", flag_only: "Flagged only" };
const OUTSIDE: Record<string, string> = { deduct: "Deducted", flag: "Flagged", both: "Deducted and flagged" };
const t = (s?: string) => (s ? s.slice(0, 5) : "");
const say = (m: Record<string, string>, k?: string) => (k ? m[k] ?? k.replace(/_/g, " ") : "—");

/** Break templates (BK-09) attach to shifts; a shift without any uses its policy set's break (BK-01–08). */
export default function Breaks() {
  const can = useCan();
  const manage = can("attendance.shift.manage");
  const [state, setState] = useState("active");
  const list = useApi<{ items: Tpl[] }>("/attendance/break-templates", { state });
  const sets = useApi<{ items: PolicySet[] }>(can("attendance.policy.manage") || can("attendance.day.view") ? "/attendance/policy-sets" : null);
  const live = (sets.data?.items ?? []).filter((s) => s.state === "active");
  const [creating, setCreating] = useState(false);
  const [sel, setSel] = useState<Tpl | null>(null);
  return (
    <>
      <PageHead title="Breaks">
        {manage && <Button kind="main" icon="add" onClick={() => setCreating(true)}>New break template</Button>}
      </PageHead>
      <TabTools>
        <Select value={state} onChange={setState} options={[{ value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }]} placeholder="Any state" />
      </TabTools>
      <div className="stack">
        <ErrorBox error={list.error} />
        <Card pad={false}>
          <Table
            rows={list.data?.items}
            onRow={manage ? setSel : undefined}
            empty="No break templates yet. A shift without any uses its policy set's break."
            cols={[
              { h: "Code", c: (b) => <Code>{b.code}</Code> },
              { h: "Name", c: (b) => b.name },
              { h: "Length", c: (b) => `${b.minutes} min` },
              { h: "Window", c: (b) => (b.window_start ? `${t(b.window_start)}–${t(b.window_end ?? "")}` : <span className="muted">Any time</span>) },
              { h: "Paid", c: (b) => <Pill value={b.paid ? "paid" : "unpaid"} /> },
              { h: "Used by", c: (b) => (b.shifts.length ? b.shifts.join(", ") : <span className="muted">No shift</span>) },
              { h: "State", c: (b) => <Pill value={b.state} /> },
            ]}
          />
        </Card>
        <div>
          <h3>Policy set break</h3>
          <p className="muted small">Applies to shifts with no break templates. A split shift&apos;s gap is set on the shift itself.</p>
        </div>
        <ErrorBox error={sets.error} />
        <Card pad={false}>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  {["Policy set", "Type", "Length", "Window", "Paid", "Over the length", "No break punched", "In force from", ""].map((h) => <th key={h}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {!sets.data ? (
                  <tr><td colSpan={9}><Skeleton h={20} /></td></tr>
                ) : (
                  live.map((s) => <SetBreakRow key={s.id} set={s} />)
                )}
              </tbody>
            </table>
            {sets.data && !live.length && <div className="empty">No active policy sets.</div>}
          </div>
        </Card>
      </div>
      {creating && <NewTemplate onClose={() => setCreating(false)} onDone={list.reload} />}
      {sel && <TemplateDetail tpl={sel} onClose={() => setSel(null)} onDone={list.reload} />}
    </>
  );
}

function NewTemplate({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const act = useAction();
  const [f, setF] = useState({ code: "", name: "", minutes: 30, paid: false, window_start: "", window_end: "" });
  const save = () =>
    act.run(() => api("/attendance/break-templates", { body: { ...f, window_start: f.window_start || null, window_end: f.window_end || null } })).then((r) => {
      if (r) {
        onDone();
        onClose();
      }
    });
  return (
    <Modal open title="New break template" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="main" disabled={act.busy} onClick={save}>Create</Button></>}>
      <div className="grid2">
        <Field label="Code" name="code" error={act.error}><input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="LUN" /></Field>
        <Field label="Name" name="name" error={act.error}><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Lunch" /></Field>
        <Field label="Length (minutes)" name="minutes" error={act.error} hint="Time beyond this is excess break (BK-06).">
          <input type="number" value={f.minutes} onChange={(e) => setF({ ...f, minutes: Number(e.target.value) })} />
        </Field>
        <Field label="Paid" name="paid" error={act.error}>
          <span className="check"><input type="checkbox" checked={f.paid} onChange={(e) => setF({ ...f, paid: e.target.checked })} /> Not deducted from hours</span>
        </Field>
        <Field label="Window from" name="window_start" error={act.error} hint="Leave both blank to allow it any time.">
          <input type="time" value={f.window_start} onChange={(e) => setF({ ...f, window_start: e.target.value })} />
        </Field>
        <Field label="Window to" name="window_end" error={act.error}>
          <input type="time" value={f.window_end} onChange={(e) => setF({ ...f, window_end: e.target.value })} />
        </Field>
      </div>
      <p className="muted small">Length, paid and window can&apos;t change later, so past days stay as calculated. To change them, make a new template and pick it in a new shift version.</p>
      <ErrorBox error={act.error} fields={["code", "name", "minutes", "paid", "window_start", "window_end"]} />
    </Modal>
  );
}

function TemplateDetail({ tpl, onClose, onDone }: { tpl: Tpl; onClose: () => void; onDone: () => void }) {
  const act = useAction();
  const [name, setName] = useState(tpl.name);
  const [ask, setAsk] = useState(false);
  const finish = (r: unknown) => {
    if (r) {
      onDone();
      onClose();
    }
  };
  const rename = () => act.run(() => api(`/attendance/break-templates/${tpl.id}`, { method: "PATCH", body: { name }, version: tpl.version })).then(finish);
  const setState = (to: string, reason = "") => act.run(() => api(`/attendance/break-templates/${tpl.id}/${to}`, { body: { reason: reason || null }, version: tpl.version })).then(finish);
  return (
    <Modal open title={`${tpl.code} · ${tpl.name}`} onClose={onClose} footer={<><Button onClick={onClose}>Close</Button><Button kind="main" disabled={act.busy} onClick={rename}>Save name</Button></>}>
      <div className="stack">
        <Field label="Name" name="name" error={act.error}><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <p className="muted small">
          {tpl.minutes} min, {tpl.paid ? "paid" : "unpaid"}, {tpl.window_start ? `${t(tpl.window_start)}–${t(tpl.window_end ?? "")}` : "any time"}.{" "}
          {tpl.shifts.length ? `Used by ${tpl.shifts.join(", ")}.` : "Not used by any shift."}
        </p>
        <div>
          {tpl.state === "active" ? <Button kind="danger" onClick={() => setAsk(true)}>Deactivate</Button> : <Button onClick={() => setState("activate")}>Activate</Button>}
        </div>
        <ErrorBox error={ask ? null : act.error} fields={["name"]} />
      </div>
      <ReasonDialog open={ask} title="Deactivate break template" busy={act.busy} error={act.error} onClose={() => setAsk(false)} onConfirm={(r) => setState("deactivate", r)} />
    </Modal>
  );
}

/** One policy set's break (BK-01–08) as a table row. */
function SetBreakRow({ set }: { set: PolicySet }) {
  const v = useApi<{ values: V }>(set.active_version ? `/attendance/policy-sets/${set.id}/versions/${set.active_version.id}` : null, { with_defaults: true });
  const x = v.data?.values;
  const none = x?.break_type === "none";
  const muted = (s: string) => <span className="muted">{s}</span>;
  const cap = x && [x.break_cap_minutes && `${x.break_cap_minutes} min`, x.break_cap_count && `${x.break_cap_count} breaks`].filter(Boolean).join(", ");
  const cells: React.ReactNode[] = !set.active_version
    ? [muted("No version in force yet"), "", "", "", "", "", ""]
    : !x
      ? [<Skeleton key="s" h={14} />, "", "", "", "", "", ""]
      : [
          say(TYPE, x.break_type),
          none ? "—" : <>{x.break_minutes ?? "—"} min{cap && <span className="muted small"> · cap {cap}</span>}</>,
          x.break_type === "window" ? <>{t(x.break_window_start)}–{t(x.break_window_end)}<span className="muted small"> · outside: {say(OUTSIDE, x.break_outside_window).toLowerCase()}</span></> : muted("Any time"),
          none ? "—" : <Pill value={x.break_paid ? "paid" : "unpaid"} />,
          none ? "—" : say(EXCESS, x.excess_break),
          x.auto_deduct_unpunched ? `Deduct ${x.auto_deduct_minutes ?? "—"} min after ${x.auto_deduct_after_hours ?? "—"} h` : muted("Nothing deducted"),
          fmtDate(set.active_version.valid_from),
        ];
  return (
    <tr>
      <td>{set.name} {set.is_default && <Pill value="default" />}{v.error && <span className="muted small"> · couldn&apos;t load</span>}</td>
      {cells.map((c, i) => <td key={i}>{c}</td>)}
      <td style={{ textAlign: "right" }}><Link className="btn" href={`/attendance/policies/${set.id}`}><Icon name="edit" /> Edit</Link></td>
    </tr>
  );
}
