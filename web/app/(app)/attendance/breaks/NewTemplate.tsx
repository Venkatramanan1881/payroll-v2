"use client";
import { useState } from "react";
import { Button, ErrorBox, Field, Modal, MultiSelect } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { useBranches, useBreakScope } from "@/lib/lookups";
import { TimeInput } from "@/components/DateTime";

type Tpl = { id: string; version: number; code: string; name: string; paid: boolean; minutes: number; window_start: string | null; window_end: string | null; branch_ids?: string[] };

/**
 * Create a break template (BK-09), or edit `tpl` while no shift uses it; `onDone` gets the saved template. Also opened from
 * the shift form, which passes the shift's branches. Branches are asked for only when breaks are set per branch.
 */
export function NewTemplate({ tpl, branchIds, onClose, onDone }: { tpl?: Tpl; branchIds?: string[]; onClose: () => void; onDone: (t: { id: string }) => void }) {
  const act = useAction();
  const { scope } = useBreakScope();
  const branches = useBranches();
  const [f, setF] = useState(tpl
    ? { code: tpl.code, name: tpl.name, minutes: tpl.minutes, paid: tpl.paid, window_start: tpl.window_start?.slice(0, 5) ?? "", window_end: tpl.window_end?.slice(0, 5) ?? "", branch_ids: tpl.branch_ids ?? [] }
    : { code: "", name: "", minutes: 30, paid: false, window_start: "", window_end: "", branch_ids: branchIds ?? [] });
  const save = () =>
    act.run(() => {
      // Set for the whole organisation, a template belongs to every branch.
      const body = { ...f, window_start: f.window_start || null, window_end: f.window_end || null, branch_ids: scope === "branch" ? f.branch_ids : [] };
      return tpl ? api<{ id: string }>(`/attendance/break-templates/${tpl.id}`, { method: "PATCH", body, version: tpl.version }) : api<{ id: string }>("/attendance/break-templates", { body });
    }).then((r) => {
      if (r) {
        onDone(r);
        onClose();
      }
    });
  return (
    <Modal open center title={tpl ? `Edit ${tpl.code}` : "New break template"} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="main" disabled={act.busy} onClick={save}>{tpl ? "Save" : "Create"}</Button></>}>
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
          <TimeInput value={f.window_start} onChange={(e) => setF({ ...f, window_start: e.target.value })} />
        </Field>
        <Field label="Window to" name="window_end" error={act.error}>
          <TimeInput value={f.window_end} onChange={(e) => setF({ ...f, window_end: e.target.value })} />
        </Field>
        {scope === "branch" && (
          <Field label="Branches" name="branch_ids" error={act.error} hint="Leave empty to offer it at every branch.">
            <MultiSelect value={f.branch_ids} onChange={(v) => setF({ ...f, branch_ids: v })} options={branches.options} placeholder="All branches" search />
          </Field>
        )}
      </div>
      <p className="muted small">Once a shift uses this template, only its name can change, so past days stay as calculated.</p>
      <ErrorBox error={act.error} fields={["code", "name", "minutes", "paid", "window_start", "window_end", "branch_ids"]} />
    </Modal>
  );
}
