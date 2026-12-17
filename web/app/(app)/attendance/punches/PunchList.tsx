"use client";
import { useState } from "react";
import { Button, Card, ErrorBox, Field, Modal, PageHead, Pill, ReasonDialog, Select, Table, TabTools, useDraft } from "@/components/ui";
import { api } from "@/lib/api";
import { today, useAction, useApi, useCan } from "@/lib/hooks";
import { addDays } from "../_shared";
import { DateInput } from "@/components/DateTime";

type Punch = {
  id: string; employee: { id: string; employee_code: string; full_name: string } | null; source: string; direction: string;
  local_time: string; local_zone: string; branch: { short_code: string } | null; device: { serial: string } | null;
  location: { fence_distance_m: number | null } | null; flags: string[]; review: { state: string } | null;
  adjudications: { kind: string; reason: string }[]; counted: boolean; voided: boolean; reason?: string;
};
const opts = (xs: string[]) => xs.map((x) => ({ value: x, label: x.replace(/_/g, " ") }));

/** Punches in a range; with `date` (and `branch`), one day's punches and no range picker (Daily review's filter). */
export function PunchList({ date, branch, review }: { date?: string; branch?: string; review?: string }) {
  const can = useCan();
  const [range, setF] = useState({ from: addDays(today(), -1), to: today() });
  const f = date ? { from: date, to: date } : range;
  const [cursor, setCursor] = useState<string | undefined>();
  const list = useApi<{ items: Punch[]; next_cursor: string | null }>("/attendance/punches", { ...f, branch_id: branch, review, cursor });
  const [adj, setAdj] = useState<Punch | null>(null);
  const [voiding, setVoiding] = useState<Punch | null>(null);
  const act = useAction();
  // Filters apply on Submit.
  const dr = useDraft(range, (v) => { setF(v); setCursor(undefined); });
  const set = (k: string) => (v: string) => dr.setDraft({ ...dr.draft, [k]: v });
  const doVoid = (reason: string) =>
    act.run(() => api(`/attendance/manual-punches/${voiding!.id}/void`, { body: { reason } })).then((r) => {
      if (r) {
        setVoiding(null);
        list.reload();
      }
    });
  return (
    <>
      {!date && (
        <TabTools>
          <Field label="From"><DateInput value={dr.draft.from} onChange={(e) => set("from")(e.target.value)} /></Field>
          <Field label="To"><DateInput value={dr.draft.to} onChange={(e) => set("to")(e.target.value)} /></Field>
          {dr.submit}
        </TabTools>
      )}
      <ErrorBox error={list.error} />
      <Card pad={false}>
        <Table exports
          rows={list.data?.items}
          empty={date ? "No punches on this date." : "No punches in this range."}
          cols={[
            { h: "Local time", c: (p) => <span title={p.local_zone}>{p.local_time?.replace("T", " ").slice(0, 16)}</span> },
            { h: "Employee", c: (p) => (p.employee ? <><span className="code">{p.employee.employee_code}</span> {p.employee.full_name}</> : <Pill value="unmapped" />) },
            { h: "Dir", c: (p) => p.direction },
            { h: "Source", c: (p) => p.source + (p.device ? ` · ${p.device.serial}` : "") },
            { h: "Branch", c: (p) => p.branch?.short_code ?? "—" },
            { h: "Flags", c: (p) => p.flags.map((x) => <Pill key={x} value={x} />) },
            { h: "Review", c: (p) => (p.review ? <Pill value={p.review.state} /> : "—") },
            { h: "Counted", c: (p) => (p.voided ? <Pill value="voided" /> : p.counted ? "Yes" : <Pill value="excluded" />) },
            {
              h: "",
              right: true,
              c: (p) =>
                p.source === "manual"
                  ? !p.voided && can("attendance.punch.manual") && <Button kind="link" onClick={() => setVoiding(p)}>Void</Button>
                  : p.employee && can("attendance.punch.adjudicate") && <Button kind="link" onClick={() => setAdj(p)}>Correct punch</Button>,
            },
          ]}
        />
      </Card>
      <div className="row" style={{ marginTop: 12 }}>
        {cursor && <Button onClick={() => setCursor(undefined)}>First page</Button>}
        {list.data?.next_cursor && <Button onClick={() => setCursor(list.data!.next_cursor!)}>Older</Button>}
      </div>
      {adj && <Adjudicate punch={adj} onClose={() => setAdj(null)} onDone={list.reload} />}
      <ReasonDialog open={!!voiding} title="Void manual punch" busy={act.busy} error={act.error} onClose={() => setVoiding(null)} onConfirm={doVoid} />
    </>
  );
}

function Adjudicate({ punch, onClose, onDone }: { punch: Punch; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ kind: punch.counted ? "exclude" : "include", new_work_date: "", new_direction: "in", reason: "" });
  const act = useAction();
  const save = () =>
    act
      .run(() =>
        api(`/attendance/punches/${punch.id}/adjudications`, {
          body: { kind: f.kind, reason: f.reason, new_work_date: f.kind === "move_date" ? f.new_work_date : null, new_direction: f.kind === "change_direction" ? f.new_direction : null },
        }),
      )
      .then((r) => {
        if (r) {
          onDone();
          onClose();
        }
      });
  return (
    <Modal open title="Correct punch" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="main" disabled={act.busy} onClick={save}>Save</Button></>}>
      <p className="muted">{punch.employee?.full_name} · {punch.local_time?.replace("T", " ").slice(0, 16)} · {punch.direction}</p>
      {punch.adjudications.length > 0 && <div className="note">Earlier: {punch.adjudications.map((a) => `${a.kind} (${a.reason})`).join("; ")}</div>}
      <div className="grid2">
        <Field label="Action" name="kind" error={act.error}><Select value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={opts(["exclude", "include", "move_date", "change_direction"])} /></Field>
        {f.kind === "move_date" && <Field label="New work date" name="new_work_date" error={act.error}><DateInput value={f.new_work_date} onChange={(e) => setF({ ...f, new_work_date: e.target.value })} /></Field>}
        {f.kind === "change_direction" && <Field label="New direction" name="new_direction" error={act.error}><Select value={f.new_direction} onChange={(v) => setF({ ...f, new_direction: v })} options={opts(["in", "out"])} /></Field>}
        <Field label="Reason" name="reason" error={act.error} wide><textarea rows={2} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
      </div>
      <ErrorBox error={act.error} fields={["kind", "new_work_date", "new_direction", "reason"]} />
    </Modal>
  );
}
