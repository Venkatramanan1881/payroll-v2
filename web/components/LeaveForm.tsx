"use client";
import { useEffect, useState } from "react";
import { Button, ErrorBox, Field, fmtDate, Icon, Modal, Select } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { today, useAction, useApi } from "@/lib/hooks";
import { useEmployeeOptions } from "@/lib/lookups";
import { DateInput } from "@/components/DateTime";

export type LeaveType = { id: string; code: string; name: string; paid: boolean; half_day: boolean; state?: string };
type Preview = { days: number; length: number; available: number | null; day_list: { date: string; portion: string; kind: string; counted: number; paid: boolean }[] };

const PORTIONS = { full: "Full day", first_half: "First half", second_half: "Second half" } as Record<string, string>;
const n = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(1));
export const daysText = (x: number) => `${n(x)} day${x === 1 ? "" : "s"}`;
export const portionText = (p: string) => PORTIONS[p] ?? p;

/** Apply for leave: own (portal) or, with onBehalf, for an employee HR picks (approved at once). */
export function LeaveForm({ types, onBehalf, onClose, onDone }: { types: LeaveType[]; onBehalf?: boolean; onClose: () => void; onDone: () => void }) {
  const [q, setQ] = useState("");
  const people = useEmployeeOptions(onBehalf ? q : undefined);
  const [f, setF] = useState({ employee_id: "", leave_type_id: types[0]?.id ?? "", from_date: today(), to_date: today(), first_day: "full", last_day: "full", reason: "" });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState<ApiError | null>(null);
  const act = useAction();
  const t = types.find((x) => x.id === f.leave_type_id);
  const single = f.from_date === f.to_date;
  const body = () => ({
    employee_id: onBehalf ? f.employee_id || null : undefined,
    leave_type_id: f.leave_type_id,
    from_date: f.from_date,
    to_date: f.to_date,
    first_day: f.first_day,
    last_day: single ? "full" : f.last_day,
    reason: f.reason,
  });

  // What the request would take, worked out by the server as the form changes.
  useEffect(() => {
    if (!f.leave_type_id || !f.from_date || !f.to_date || (onBehalf && !f.employee_id)) return setPreview(null);
    let live = true;
    const h = setTimeout(() => {
      api<Preview>("/leave/requests/preview", { body: { ...body(), reason: undefined } }).then(
        (p) => live && (setPreview(p), setPreviewError(null)),
        (e) => live && (setPreview(null), setPreviewError(e)),
      );
    }, 300);
    return () => {
      live = false;
      clearTimeout(h);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.employee_id, f.leave_type_id, f.from_date, f.to_date, f.first_day, f.last_day, single]);

  const save = () => act.run(() => api("/leave/requests", { body: body() })).then((r) => r && (onDone(), onClose()));
  const firstOpts = single ? ["full", "first_half", "second_half"] : ["full", "second_half"];

  return (
    <Modal
      open
      title={onBehalf ? "Apply leave for an employee" : "Apply for leave"}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="main" disabled={act.busy || !!previewError} onClick={save}>{onBehalf ? "Save as approved" : "Send request"}</Button>
        </>
      }
    >
      <div className="grid2">
        {onBehalf && (
          <Field label="Employee" name="employee_id" error={act.error} wide required>
            <Select value={f.employee_id} onChange={(v) => setF({ ...f, employee_id: v })} options={people.options} onSearch={setQ} placeholder="Search by name or code" />
          </Field>
        )}
        <Field label="Leave type" name="leave_type_id" error={act.error} wide required>
          <Select value={f.leave_type_id} onChange={(v) => setF({ ...f, leave_type_id: v, first_day: "full", last_day: "full" })} options={types.map((x) => ({ value: x.id, label: `${x.code} · ${x.name}${x.paid ? "" : " (unpaid)"}` }))} />
        </Field>
        <Field label="From" name="from_date" error={act.error} required>
          <DateInput value={f.from_date} onChange={(e) => setF({ ...f, from_date: e.target.value, to_date: e.target.value > f.to_date ? e.target.value : f.to_date })} />
        </Field>
        <Field label="To" name="to_date" error={act.error} required>
          <DateInput value={f.to_date} min={f.from_date} onChange={(e) => setF({ ...f, to_date: e.target.value })} />
        </Field>
        {t?.half_day && (
          <Field label={single ? "Part of the day" : "First day"} name="first_day" error={act.error}>
            <Select value={firstOpts.includes(f.first_day) ? f.first_day : "full"} onChange={(v) => setF({ ...f, first_day: v })} options={firstOpts.map((p) => ({ value: p, label: portionText(p) }))} />
          </Field>
        )}
        {t?.half_day && !single && (
          <Field label="Last day" name="last_day" error={act.error}>
            <Select value={f.last_day} onChange={(v) => setF({ ...f, last_day: v })} options={["full", "first_half"].map((p) => ({ value: p, label: portionText(p) }))} />
          </Field>
        )}
        <Field label="Reason" name="reason" error={act.error} wide required>
          <textarea rows={2} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
        </Field>
      </div>
      {preview && (
        <div className="note">
          <b>Takes {daysText(preview.days)}</b>
          {preview.length !== preview.days && <> · {daysText(preview.length - preview.days)} unpaid</>}
          {preview.available != null && <> · {daysText(preview.available)} available before this</>}
          <div className="muted small" style={{ marginTop: 4 }}>
            {preview.day_list
              .map((d) => `${fmtDate(d.date)}: ${d.kind === "off" ? "weekly off / holiday, not counted" : d.kind === "sandwich" ? "sandwiched off day, counted" : portionText(d.portion)}`)
              .join(" · ")}
          </div>
        </div>
      )}
      <ErrorBox error={act.error ?? previewError} fields={["employee_id", "leave_type_id", "from_date", "to_date", "first_day", "last_day", "reason"]} />
    </Modal>
  );
}

/** Leave types the caller may use (active only). */
export function useLeaveTypes() {
  const r = useApi<{ items: LeaveType[] }>("/leave/types", { state: "active" });
  return { ...r, types: r.data?.items ?? [] };
}

export type LeaveReq = {
  id: string; employee: { id: string; employee_code: string; full_name: string }; leave_type: { id: string; code: string; name: string; paid: boolean };
  from_date: string; to_date: string; first_day: string; last_day: string; days: number; reason: string; state: string; level: number; levels: number;
  on_behalf: boolean; source: string; current_approver: string | null; cancel_reason: string | null; created_at: string; version: number; raised_by: string;
  day_list: { date: string; portion: string; kind: string; counted: number; paid: boolean }[];
  decisions: { level: number; action: string; reason: string | null; at: string }[];
};

/** "12 Dec 2026 (second half) – 14 Dec 2026" */
export function dates(r: LeaveReq) {
  const one = r.from_date === r.to_date;
  const a = `${fmtDate(r.from_date)}${r.first_day !== "full" ? ` (${portionText(r.first_day).toLowerCase()})` : ""}`;
  return one ? a : `${a} – ${fmtDate(r.to_date)}${r.last_day !== "full" ? ` (${portionText(r.last_day).toLowerCase()})` : ""}`;
}
export const sandwiched = (r: LeaveReq) => r.day_list.filter((d) => d.kind === "sandwich").length;

type Person = { id: string; employee_code: string; full_name: string };

/** All active employees of a branch (the list API pages by 200). */
async function branchPeople(branch: string): Promise<Person[]> {
  const out: Person[] = [];
  let cursor: string | undefined;
  do {
    const r = await api<{ items: Person[]; next_cursor?: string | null }>("/employees", { query: { branch_id: branch, status: "active", limit: 200, cursor } });
    out.push(...r.items);
    cursor = r.next_cursor ?? undefined;
  } while (cursor);
  return out;
}

/**
 * HR applies the same leave for many people at once (a branch, or some of it), approved straight away. Each person is
 * checked like a single request (balance, overlap, eligibility); those that can't take it are listed with the reason.
 */
export function BulkLeave({ types, branches, onClose, onDone }: { types: LeaveType[]; branches: { value: string; label: string }[]; onClose: () => void; onDone: () => void }) {
  const [branch, setBranch] = useState("");
  const [people, setPeople] = useState<Person[] | null>(null);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const [qDraft, setQDraft] = useState("");
  const [sort, setSort] = useState<"code" | "name">("code");
  const [f, setF] = useState({ leave_type_id: types[0]?.id ?? "", from_date: today(), to_date: today(), first_day: "full", last_day: "full", reason: "" });
  const [progress, setProgress] = useState<{ done: number; ok: number; failed: { who: Person; message: string }[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const t = types.find((x) => x.id === f.leave_type_id);
  const single = f.from_date === f.to_date;

  useEffect(() => {
    setPeople(null);
    setPicked(new Set());
    setLoadError(null);
    setQ("");
    setQDraft("");
    if (!branch) return;
    let live = true;
    branchPeople(branch).then(
      (p) => live && (setPeople(p), setPicked(new Set(p.map((x) => x.id)))),
      (e) => live && setLoadError(e),
    );
    return () => {
      live = false;
    };
  }, [branch]);

  const byCode = (a: Person, b: Person) => a.employee_code.localeCompare(b.employee_code, undefined, { numeric: true });
  const byName = (a: Person, b: Person) => a.full_name.localeCompare(b.full_name, undefined, { sensitivity: "base" }) || byCode(a, b);
  const shown = (people ?? [])
    .filter((p) => !q || `${p.employee_code} ${p.full_name}`.toLowerCase().includes(q.toLowerCase()))
    .sort(sort === "name" ? byName : byCode);
  const allShown = shown.length > 0 && shown.every((p) => picked.has(p.id));
  const flip = (ids: string[], on: boolean) => setPicked((s) => { const n = new Set(s); ids.forEach((id) => (on ? n.add(id) : n.delete(id))); return n; });

  const run = async () => {
    const who = (people ?? []).filter((p) => picked.has(p.id));
    const state = { done: 0, ok: 0, failed: [] as { who: Person; message: string }[] };
    setBusy(true);
    setProgress({ ...state });
    const body = (p: Person) => ({ employee_id: p.id, leave_type_id: f.leave_type_id, from_date: f.from_date, to_date: f.to_date, first_day: f.first_day, last_day: single ? "full" : f.last_day, reason: f.reason });
    // Four at a time: quick, without flooding the server.
    for (let i = 0; i < who.length; i += 4) {
      await Promise.all(
        who.slice(i, i + 4).map((p) =>
          api("/leave/requests", { body: body(p) }).then(
            () => void state.ok++,
            (e) => void state.failed.push({ who: p, message: e instanceof ApiError ? e.errors[0]?.message ?? e.detail ?? e.title : String(e) }),
          ),
        ),
      );
      state.done = Math.min(i + 4, who.length);
      setProgress({ ...state, failed: [...state.failed] });
    }
    setBusy(false);
    if (state.ok) onDone();
  };

  const firstOpts = single ? ["full", "first_half", "second_half"] : ["full", "second_half"];
  const finished = progress && !busy;
  return (
    <Modal
      open
      wide
      title="Apply leave for many people"
      onClose={busy ? () => {} : onClose}
      footer={
        finished ? (
          <Button kind="main" onClick={onClose}>Done</Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={busy}>Cancel</Button>
            <Button kind="main" disabled={busy || !picked.size || !f.reason.trim() || !f.leave_type_id} onClick={run}>
              {busy ? `Saving ${progress?.done ?? 0} of ${picked.size}…` : `Save for ${picked.size} ${picked.size === 1 ? "person" : "people"}`}
            </Button>
          </>
        )
      }
    >
      {finished ? (
        <>
          <div className="note">
            <b>Leave saved as approved for {progress.ok} {progress.ok === 1 ? "person" : "people"}.</b>
            {progress.failed.length > 0 && <> {progress.failed.length} could not take it:</>}
          </div>
          {progress.failed.length > 0 && (
            <ul className="small">
              {progress.failed.map((x) => <li key={x.who.id}><b>{x.who.full_name}</b> ({x.who.employee_code}): {x.message}</li>)}
            </ul>
          )}
        </>
      ) : (
        <>
          <div className="bulk-form">
            <Field label="Leave type" required>
              <Select value={f.leave_type_id} onChange={(v) => setF({ ...f, leave_type_id: v, first_day: "full", last_day: "full" })} options={types.map((x) => ({ value: x.id, label: `${x.code} · ${x.name}${x.paid ? "" : " (unpaid)"}` }))} />
            </Field>
            <Field label="From" required>
              <DateInput value={f.from_date} onChange={(e) => setF({ ...f, from_date: e.target.value, to_date: e.target.value > f.to_date ? e.target.value : f.to_date })} />
            </Field>
            <Field label="To" required><DateInput value={f.to_date} min={f.from_date} onChange={(e) => setF({ ...f, to_date: e.target.value })} /></Field>
            {t?.half_day && (
              <Field label={single ? "Part of the day" : "First day"}>
                <Select value={firstOpts.includes(f.first_day) ? f.first_day : "full"} onChange={(v) => setF({ ...f, first_day: v })} options={firstOpts.map((p) => ({ value: p, label: portionText(p) }))} />
              </Field>
            )}
            {t?.half_day && !single && (
              <Field label="Last day">
                <Select value={f.last_day} onChange={(v) => setF({ ...f, last_day: v })} options={["full", "first_half"].map((p) => ({ value: p, label: portionText(p) }))} />
              </Field>
            )}
            <div className={`bulk-reason span${!t?.half_day ? 3 : single ? 2 : 1}`}>
              <Field label="Reason" required><input value={f.reason} placeholder="Such as Branch closed for repairs" onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
            </div>
          </div>
          <h3 className="set-head">Who</h3>
          <div className="bulk-who">
            <div className="bulk-bar">
              <div className="bulk-branch"><Select value={branch} onChange={setBranch} options={branches} placeholder="Choose a branch" /></div>
              <form className="bulk-search" onSubmit={(e) => { e.preventDefault(); setQ(qDraft.trim()); }}>
                <div className="set-search">
                  <Icon name="search" />
                  <input value={qDraft} placeholder="Find by name or code" aria-label="Find people" disabled={!people} onChange={(e) => { setQDraft(e.target.value); if (!e.target.value) setQ(""); }} />
                </div>
                <Button type="submit" icon="search" disabled={!people}>Search</Button>
              </form>
              <div className="bulk-sort">
                <Select value={sort} onChange={(v) => setSort(v as "code" | "name")} options={[{ value: "code", label: "Sort by code" }, { value: "name", label: "Sort by name" }]} />
              </div>
            </div>
            <ErrorBox error={loadError} />
            {!branch && <p className="muted small bulk-empty">Choose a branch to list its people. Everyone is ticked; untick anyone who is not on leave.</p>}
            {branch && !people && !loadError && <p className="muted small bulk-empty">Loading the branch's employees…</p>}
            {people && (
              <div className="bulk-people">
                <label className="row bulk-all">
                  <input type="checkbox" checked={allShown} onChange={(e) => flip(shown.map((p) => p.id), e.target.checked)} />
                  <b>{q ? `Everyone found (${shown.length})` : "Everyone in the branch"}</b>
                  <span className="muted small">{picked.size} of {people.length} chosen</span>
                </label>
                {shown.map((p) => (
                  <label key={p.id} className="row">
                    <input type="checkbox" checked={picked.has(p.id)} onChange={(e) => flip([p.id], e.target.checked)} />
                    <span>{p.full_name}</span>
                    <span className="muted small">{p.employee_code}</span>
                  </label>
                ))}
                {people.length === 0 && <p className="muted small">No active employees in this branch.</p>}
                {people.length > 0 && shown.length === 0 && <p className="muted small">Nobody here matches “{q}”.</p>}
              </div>
            )}
          </div>
          {progress && busy && <p className="muted small">Saved {progress.done} of {picked.size}…</p>}
        </>
      )}
    </Modal>
  );
}
