"use client";
import { useState } from "react";
import Link from "next/link";
import { Button, Card, Code, ErrorBox, Field, Icon, Modal, MultiSelect, PageHead, Pill, ReasonDialog, Table } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useApi, useCan } from "@/lib/hooks";
import { useBranches, useBreakScope } from "@/lib/lookups";
import { NewTemplate } from "./NewTemplate";

type Tpl = { id: string; code: string; name: string; paid: boolean; minutes: number; window_start: string | null; window_end: string | null; branch_ids: string[]; state: string; version: number; used: boolean; shifts: string[] };
const t = (s?: string) => (s ? s.slice(0, 5) : "");

/** Break templates (BK-09) attach to shifts. Set for the whole organisation or per branch (OR setting break_scope). */
export default function Breaks() {
  const can = useCan();
  const manage = can("attendance.shift.manage");
  const list = useApi<{ items: Tpl[] }>("/attendance/break-templates");
  const { scope } = useBreakScope();
  const branches = useBranches();
  const bname = (ids: string[]) => (ids.length ? ids.map((id) => branches.data?.items.find((b) => b.id === id)?.name ?? "…").join(", ") : "All branches");
  const [creating, setCreating] = useState(false);
  const [sel, setSel] = useState<Tpl | null>(null);
  return (
    <>
      <PageHead title="Break templates">
        {manage && <Button kind="main" icon="add" onClick={() => setCreating(true)}>New break template</Button>}
      </PageHead>
      <div className="stack">
        <div className="card scope-note">
          <Icon name={scope === "branch" ? "store" : "corporate_fare"} />
          <span>
            {scope === "branch"
              ? <>Breaks are set <b>per branch</b>. A shift offers only the breaks of its branches.</>
              : <>Breaks are set <b>for the whole organisation</b>. Every shift can use every break.</>}
          </span>
          {can("org.settings.edit") && <Link href="/org/settings?tab=OR" className="btn">Change</Link>}
        </div>
        <ErrorBox error={list.error} />
        <Card pad={false}>
          <Table fill={false}
            rows={list.data?.items}
            onRow={manage ? setSel : undefined}
            empty="No break templates yet."
            cols={[
              { h: "Code", c: (b) => <Code>{b.code}</Code> },
              { h: "Name", c: (b) => b.name },
              { h: "Length", c: (b) => `${b.minutes} min` },
              { h: "Window", c: (b) => (b.window_start ? `${t(b.window_start)}–${t(b.window_end ?? "")}` : <span className="muted">Any time</span>) },
              { h: "Paid", c: (b) => <Pill value={b.paid ? "paid" : "unpaid"} /> },
              ...(scope === "branch" ? [{ h: "Branches", c: (b: Tpl) => bname(b.branch_ids ?? []) }] : []),
              { h: "Used by", c: (b) => (b.shifts.length ? b.shifts.join(", ") : <span className="muted">No shift</span>) },
              { h: "State", c: (b) => <Pill value={b.state} />, filter: ["active"] },
            ]}
          />
        </Card>
      </div>
      {creating && <NewTemplate onClose={() => setCreating(false)} onDone={() => list.reload()} />}
      {sel && <TemplateDetail tpl={sel} onClose={() => setSel(null)} onDone={list.reload} />}
    </>
  );
}

function TemplateDetail({ tpl, onClose, onDone }: { tpl: Tpl; onClose: () => void; onDone: () => void }) {
  const act = useAction();
  const { scope } = useBreakScope();
  const branches = useBranches();
  const [name, setName] = useState(tpl.name);
  const [branchIds, setBranchIds] = useState<string[]>(tpl.branch_ids ?? []);
  const [ask, setAsk] = useState(false);
  const [editing, setEditing] = useState(false);
  const finish = (r: unknown) => {
    if (r) {
      onDone();
      onClose();
    }
  };
  // Name and branches can change even once a shift uses the template.
  const rename = () =>
    act.run(() => api(`/attendance/break-templates/${tpl.id}`, { method: "PATCH", body: scope === "branch" ? { name, branch_ids: branchIds } : { name }, version: tpl.version })).then(finish);
  const setState = (to: string, reason = "") => act.run(() => api(`/attendance/break-templates/${tpl.id}/${to}`, { body: { reason: reason || null }, version: tpl.version })).then(finish);
  return (
    <Modal open title={`${tpl.code} · ${tpl.name}`} onClose={onClose} center footer={<><Button onClick={onClose}>Close</Button><Button kind="main" disabled={act.busy} onClick={rename}>{scope === "branch" ? "Save" : "Save name"}</Button></>}>
      <div className="stack">
        <Field label="Name" name="name" error={act.error}><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {scope === "branch" && (
          <Field label="Branches" name="branch_ids" error={act.error} hint="Leave empty to offer it at every branch.">
            <MultiSelect value={branchIds} onChange={setBranchIds} options={branches.options} placeholder="All branches" search />
          </Field>
        )}
        <p className="muted small">
          {tpl.minutes} min, {tpl.paid ? "paid" : "unpaid"}, {tpl.window_start ? `${t(tpl.window_start)}–${t(tpl.window_end ?? "")}` : "any time"}.{" "}
          {tpl.shifts.length ? `Used by ${tpl.shifts.join(", ")}.` : "Not used by any shift."}
        </p>
        {!tpl.used && <p className="muted small">No shift uses it yet, so its length, pay and window can still be changed.</p>}
        <div className="row" style={{ gap: 8 }}>
          {!tpl.used && <Button icon="edit" onClick={() => setEditing(true)}>Edit</Button>}
          {tpl.state === "active" ? <Button kind="danger" onClick={() => setAsk(true)}>Deactivate</Button> : <Button onClick={() => setState("activate")}>Activate</Button>}
        </div>
        <ErrorBox error={ask ? null : act.error} fields={["name", "branch_ids"]} />
      </div>
      {editing && <NewTemplate tpl={tpl} onClose={() => setEditing(false)} onDone={() => { onDone(); onClose(); }} />}
      <ReasonDialog open={ask} title="Deactivate break template" busy={act.busy} error={act.error} onClose={() => setAsk(false)} onConfirm={(r) => setState("deactivate", r)} />
    </Modal>
  );
}
