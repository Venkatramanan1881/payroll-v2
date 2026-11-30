"use client";
import { useState } from "react";
import { Button, ErrorBox, Field, Modal } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";

type Tpl = { id: string; version: number; code: string; name: string; paid: boolean; minutes: number; window_start: string | null; window_end: string | null };

/** Create a break template (BK-09), or edit `tpl` while no shift uses it; `onDone` gets the saved template. Also opened from the shift form. */
export function NewTemplate({ tpl, onClose, onDone }: { tpl?: Tpl; onClose: () => void; onDone: (t: { id: string }) => void }) {
  const act = useAction();
  const [f, setF] = useState(tpl
    ? { code: tpl.code, name: tpl.name, minutes: tpl.minutes, paid: tpl.paid, window_start: tpl.window_start?.slice(0, 5) ?? "", window_end: tpl.window_end?.slice(0, 5) ?? "" }
    : { code: "", name: "", minutes: 30, paid: false, window_start: "", window_end: "" });
  const save = () =>
    act.run(() => {
      const body = { ...f, window_start: f.window_start || null, window_end: f.window_end || null };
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
          <input type="time" value={f.window_start} onChange={(e) => setF({ ...f, window_start: e.target.value })} />
        </Field>
        <Field label="Window to" name="window_end" error={act.error}>
          <input type="time" value={f.window_end} onChange={(e) => setF({ ...f, window_end: e.target.value })} />
        </Field>
      </div>
      <p className="muted small">Once a shift uses this template, only its name can change, so past days stay as calculated.</p>
      <ErrorBox error={act.error} fields={["code", "name", "minutes", "paid", "window_start", "window_end"]} />
    </Modal>
  );
}
