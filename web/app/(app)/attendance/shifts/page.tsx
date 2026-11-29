"use client";
import Link from "next/link";
import { useState } from "react";
import { Button, Card, Code, ErrorBox, Field, fmtDate, Modal, PageHead, Pill, ReasonDialog, Select, Table, TabTools } from "@/components/ui";
import { api } from "@/lib/api";
import { today, useAction, useApi, useCan } from "@/lib/hooks";
import { useBranches } from "@/lib/lookups";
import { hhmm, toTime } from "../_shared";

type Times = Record<string, any>;
type Shift = { id: string; code: string; name: string; branch_id: string | null; state: string; version: number; current: (Times & { valid_from: string }) | null };

// ShiftTimes defaults (core/src/shifts.rs).
const DEFAULT_TIMES: Times = {
  kind: "fixed", start_time: "09:00", end_time: "18:00", is_night: false, night_date_rule: "start_date", required_minutes: 480,
  window_before_min: 180, window_after_min: 360, flex_earliest: "", flex_latest: "", core_start: "", core_end: "",
  break_kind: "", break_start: "", break_end: "", half_day_point: "middle", half_day_time: "", break_ids: [],
};
type Brk = { id: string; code: string; name: string; paid: boolean; minutes: number; window_start: string | null; window_end: string | null };
const brkText = (b: Brk) => `${b.minutes} min, ${b.paid ? "paid" : "unpaid"}${b.window_start ? `, ${hhmm(b.window_start)}–${hhmm(b.window_end)}` : ""}`;
const breakCell = (v: Times | null | undefined) =>
  v?.break_kind ? `Gap ${hhmm(v.break_start)}–${hhmm(v.break_end)}` : v?.breaks?.length ? v.breaks.map((b: Brk) => b.code).join(", ") : <span className="muted">From policy set</span>;
const TIME_KEYS = ["start_time", "end_time", "flex_earliest", "flex_latest", "core_start", "core_end", "break_start", "break_end", "half_day_time"];
const opts = (xs: string[]) => xs.map((x) => ({ value: x, label: LABEL[x] ?? x.replace(/_/g, " ") }));
const LABEL: Record<string, string> = {
  fixed: "Fixed times", flexible: "Flexible hours", flexible_core: "Flexible with core hours", split: "Split (two parts)",
  start_date: "Day it starts", end_date: "Day it ends",
  window: "Any time in a window",
  middle: "Middle of the shift", fixed_time: "At a set time", break_start: "When the break starts",
};
const KIND_HINT: Record<string, string> = {
  fixed: "Works the set start to end; late and early are checked.",
  flexible: "Only hours count; come any time between the flex earliest and latest.",
  flexible_core: "Hours count, and the core hours must be covered.",
  split: "Two parts with a gap; the gap is this shift's break.",
};
const kindLabel = (k?: string) => (k ? LABEL[k] ?? k : "—");

/** Form values → API body: times get seconds, blanks become null. */
const timesBody = (t: Times) =>
  Object.fromEntries(Object.keys(DEFAULT_TIMES).map((k) => [k, TIME_KEYS.includes(k) ? toTime(t[k]) : k === "break_kind" ? (t.kind === "split" && t[k]) || null : k === "break_ids" ? (t.kind === "split" ? [] : t[k]) : t[k]]));
const fromVersion = (v: Times | null) => (v ? Object.fromEntries(Object.keys(DEFAULT_TIMES).map((k) => [k, TIME_KEYS.includes(k) ? hhmm(v[k]) : k === "break_ids" ? (v.breaks ?? []).map((b: Brk) => b.id) : v[k] ?? ""])) : { ...DEFAULT_TIMES });

function TimesForm({ t, set, error }: { t: Times; set: (t: Times) => void; error: any }) {
  const f = (k: string) => (v: any) => set({ ...t, [k]: v });
  const brks = useApi<{ items: Brk[] }>("/attendance/break-templates", { state: "active" });
  const ids: string[] = t.break_ids ?? [];
  const time = (k: string, label: string, hint?: string) => (
    <Field label={label} name={k} error={error} hint={hint}>
      <input type="time" value={t[k] ?? ""} onChange={(e) => f(k)(e.target.value)} />
    </Field>
  );
  const num = (k: string, label: string, hint?: string) => (
    <Field label={label} name={k} error={error} hint={hint}>
      <input type="number" value={t[k]} onChange={(e) => f(k)(Number(e.target.value))} />
    </Field>
  );
  return (
    <div className="grid2">
      <Field label="Kind" name="kind" error={error} hint={KIND_HINT[t.kind]}>
        <Select value={t.kind} onChange={f("kind")} options={opts(["fixed", "flexible", "flexible_core", "split"])} />
      </Field>
      {time("start_time", "Start")}
      {time("end_time", "End")}
      {num("required_minutes", "Hours needed (minutes)", "Minutes worked for a full day, e.g. 480 = 8 hours.")}
      {num("window_before_min", "Punch window before start (min)", "How early a punch still counts for this shift.")}
      {num("window_after_min", "Punch window after end (min)", "How late a punch still counts for this shift.")}
      <Field label="Night shift" name="is_night" error={error}>
        <span className="check"><input type="checkbox" checked={!!t.is_night} onChange={(e) => f("is_night")(e.target.checked)} /> Crosses midnight</span>
      </Field>
      {t.is_night && (
        <Field label="Count the night on" name="night_date_rule" error={error} hint="Which date the attendance is recorded against.">
          <Select value={t.night_date_rule} onChange={f("night_date_rule")} options={opts(["start_date", "end_date"])} />
        </Field>
      )}
      {(t.kind === "flexible" || t.kind === "flexible_core") && (
        <>
          {time("flex_earliest", "Earliest start", "No one can start before this.")}
          {time("flex_latest", "Latest end", "Work after this doesn't count.")}
        </>
      )}
      {t.kind === "flexible_core" && (
        <>
          {time("core_start", "Core hours from", "Must be present from this time…")}
          {time("core_end", "Core hours to", "…until this time.")}
        </>
      )}
      {/* Only a split shift carries its break (the gap); other breaks come from the policy set (BK, AC-AT-01.2). */}
      {t.kind === "split" && (
        <Field label="Gap between parts" name="break_kind" error={error} hint="Fixed times: the gap is exactly these times. Window: taken any time inside it.">
          <Select value={t.break_kind} onChange={f("break_kind")} options={opts(["fixed", "window"])} placeholder="No gap" />
        </Field>
      )}
      {t.kind === "split" && t.break_kind && (
        <>
          {time("break_start", "Gap starts")}
          {time("break_end", "Gap ends")}
        </>
      )}
      {t.kind !== "split" && (
        <Field label="Breaks" name="break_ids" error={error} wide hint={<>None ticked = the policy set&apos;s break applies. Make templates on the <Link href="/attendance/breaks">Breaks</Link> tab.</>}>
          <div className="stack" style={{ gap: 6 }}>
            {(brks.data?.items ?? []).map((b) => (
              <label key={b.id} className="check">
                <input type="checkbox" checked={ids.includes(b.id)} onChange={(e) => f("break_ids")(e.target.checked ? [...ids, b.id] : ids.filter((x) => x !== b.id))} />
                <span><Code>{b.code}</Code> {b.name} <span className="muted small">· {brkText(b)}</span></span>
              </label>
            ))}
            {brks.data && !brks.data.items.length && <span className="muted small">No break templates yet.</span>}
          </div>
        </Field>
      )}
      <Field label="Half day splits at" name="half_day_point" error={error} hint="Where the first half ends and the second begins, for half-day leave: late and early are checked against it.">
        <Select value={t.half_day_point} onChange={f("half_day_point")} options={opts(["middle", "fixed_time", t.kind === "split" ? "break_start" : ""].filter(Boolean))} />
      </Field>
      {t.half_day_point === "fixed_time" && time("half_day_time", "Half day at")}
    </div>
  );
}

export default function Shifts() {
  const can = useCan();
  const manage = can("attendance.shift.manage");
  const branches = useBranches();
  const [state, setState] = useState("active");
  const [branch, setBranch] = useState("");
  const list = useApi<{ items: Shift[] }>("/attendance/shifts", { state, branch_id: branch });
  const [creating, setCreating] = useState(false);
  const [sel, setSel] = useState<Shift | null>(null);
  const bname = (id: string | null) => (id ? branches.options.find((o) => o.value === id)?.label ?? "—" : "All branches");

  return (
    <>
      <PageHead title="Shifts">
        {manage && <Button kind="main" icon="add" onClick={() => setCreating(true)}>New shift</Button>}
      </PageHead>
      <TabTools>
        <Select value={state} onChange={setState} options={opts(["active", "inactive"])} placeholder="Any state" />
        <Select value={branch} onChange={setBranch} options={branches.options} placeholder="Any branch" />
      </TabTools>
      <ErrorBox error={list.error} />
      <Card pad={false}>
        <Table
          rows={list.data?.items}
          onRow={setSel}
          empty="No shifts yet."
          cols={[
            { h: "Code", c: (s) => <Code>{s.code}</Code> },
            { h: "Name", c: (s) => s.name },
            { h: "Branch", c: (s) => bname(s.branch_id) },
            { h: "Kind", c: (s) => kindLabel(s.current?.kind) },
            { h: "Times", c: (s) => (s.current ? `${hhmm(s.current.start_time)}–${hhmm(s.current.end_time)}${s.current.is_night ? " (+1d)" : ""}` : "—") },
            { h: "Hours", c: (s) => (s.current ? `${s.current.required_minutes / 60} h` : "—") },
            { h: "Break", c: (s) => breakCell(s.current) },
            { h: "State", c: (s) => <Pill value={s.state} /> },
          ]}
        />
      </Card>
      {creating && <CreateShift branches={branches.options} onClose={() => setCreating(false)} onDone={list.reload} />}
      {sel && <ShiftDetail shift={sel} manage={manage} branches={branches.options} onClose={() => setSel(null)} onChanged={list.reload} />}
    </>
  );
}

function CreateShift({ branches, onClose, onDone }: { branches: { value: string; label: string }[]; onClose: () => void; onDone: () => void }) {
  const act = useAction();
  const [head, setHead] = useState({ code: "", name: "", branch_id: "", valid_from: today() });
  const [t, setT] = useState<Times>({ ...DEFAULT_TIMES });
  const save = () =>
    act.run(() => api("/attendance/shifts", { body: { ...head, branch_id: head.branch_id || null, ...timesBody(t) } })).then((r) => {
      if (r) {
        onDone();
        onClose();
      }
    });
  return (
    <Modal open wide title="New shift" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="main" disabled={act.busy} onClick={save}>Create</Button></>}>
      <div className="grid2 form-section">
        <Field label="Code" name="code" error={act.error}><input value={head.code} onChange={(e) => setHead({ ...head, code: e.target.value })} /></Field>
        <Field label="Name" name="name" error={act.error}><input value={head.name} onChange={(e) => setHead({ ...head, name: e.target.value })} /></Field>
        <Field label="Branch" name="branch_id" error={act.error} hint="Blank = usable at every branch">
          <Select value={head.branch_id} onChange={(v) => setHead({ ...head, branch_id: v })} options={branches} placeholder="All branches" />
        </Field>
        <Field label="Times start from" name="valid_from" error={act.error}><input type="date" value={head.valid_from} onChange={(e) => setHead({ ...head, valid_from: e.target.value })} /></Field>
      </div>
      <TimesForm t={t} set={setT} error={act.error} />
      <ErrorBox error={act.error} fields={["code", "name", "branch_id", "valid_from", ...Object.keys(DEFAULT_TIMES)]} />
    </Modal>
  );
}

function ShiftDetail({ shift, manage, branches, onClose, onChanged }: { shift: Shift; manage: boolean; branches: { value: string; label: string }[]; onClose: () => void; onChanged: () => void }) {
  const versions = useApi<{ items: (Times & { id: string; valid_from: string; state: string })[] }>(`/attendance/shifts/${shift.id}/versions`);
  const act = useAction();
  const [doc, setDoc] = useState(shift);
  const [name, setName] = useState(shift.name);
  const [branch, setBranch] = useState(shift.branch_id ?? "");
  const [adding, setAdding] = useState(false);
  const [from, setFrom] = useState(today());
  const [t, setT] = useState<Times>(fromVersion(shift.current));
  const [ask, setAsk] = useState<null | "deactivate" | { discard: string }>(null);
  const refresh = (d?: Shift) => {
    if (d) setDoc(d);
    onChanged();
  };
  const rename = () => act.run(() => api<Shift>(`/attendance/shifts/${doc.id}`, { method: "PATCH", body: { name, branch_id: branch || null }, version: doc.version })).then((d) => d && refresh(d));
  const addVersion = () =>
    act.run(() => api(`/attendance/shifts/${doc.id}/versions`, { body: { valid_from: from, ...timesBody(t) } })).then((r) => {
      if (r) {
        setAdding(false);
        versions.reload();
        refresh();
      }
    });
  const setState = (to: "activate" | "deactivate", reason = "") =>
    act.run(() => api<Shift>(`/attendance/shifts/${doc.id}/${to}`, { body: { reason: reason || null }, version: doc.version })).then((d) => {
      if (d) {
        setAsk(null);
        refresh(d);
      }
    });
  const discard = (vid: string, reason: string) =>
    act.run(() => api(`/attendance/shifts/${doc.id}/versions/${vid}/discard`, { body: { reason: reason || null } })).then((r) => {
      if (r) {
        setAsk(null);
        versions.reload();
      }
    });

  return (
    <Modal open wide title={`${doc.code} · ${doc.name}`} onClose={onClose}>
      <div className="stack">
        {manage && (
          <div className="filters">
            <Field label="Name" name="name" error={act.error}><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Branch" name="branch_id" error={act.error}><Select value={branch} onChange={setBranch} options={branches} placeholder="All branches" /></Field>
            <Button onClick={rename} disabled={act.busy}>Save</Button>
            {doc.state === "active" ? (
              <Button kind="danger" onClick={() => setAsk("deactivate")}>Deactivate</Button>
            ) : (
              <Button onClick={() => setState("activate")}>Activate</Button>
            )}
          </div>
        )}
        <ErrorBox error={ask ? null : act.error} fields={["name", "branch_id", "valid_from", ...Object.keys(DEFAULT_TIMES)]} />
        <div className="spread">
          <h3>Versions</h3>
          {manage && !adding && <Button icon="add" onClick={() => setAdding(true)}>New version</Button>}
        </div>
        {adding && (
          <Card title="New version" actions={<><Button onClick={() => setAdding(false)}>Cancel</Button><Button kind="main" disabled={act.busy} onClick={addVersion}>Save version</Button></>}>
            <div className="form-section">
              <Field label="Starts from" name="valid_from" error={act.error}><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            </div>
            <TimesForm t={t} set={setT} error={act.error} />
          </Card>
        )}
        <Table
          rows={versions.data?.items}
          cols={[
            { h: "From", c: (v) => fmtDate(v.valid_from) },
            { h: "Kind", c: (v) => kindLabel(v.kind) },
            { h: "Times", c: (v) => `${hhmm(v.start_time)}–${hhmm(v.end_time)}` },
            { h: "Required", c: (v) => `${v.required_minutes} min` },
            { h: "Break", c: (v) => breakCell(v) },
            { h: "State", c: (v) => <Pill value={v.state} /> },
            { h: "", c: (v) => manage && v.state === "scheduled" && <Button kind="link" onClick={() => setAsk({ discard: v.id })}>Discard</Button>, right: true },
          ]}
        />
      </div>
      <ReasonDialog
        open={!!ask}
        title={ask === "deactivate" ? "Deactivate shift" : "Discard scheduled version"}
        required={ask === "deactivate"}
        busy={act.busy}
        error={act.error}
        onClose={() => setAsk(null)}
        onConfirm={(r) => (ask === "deactivate" ? setState("deactivate", r) : ask && discard(ask.discard, r))}
      />
    </Modal>
  );
}
