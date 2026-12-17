"use client";
import { useEffect, useState } from "react";
import { Button, ErrorBox, Field, fmtDate, Icon, mins, Pill, ReasonDialog, Select, Skeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { addDays } from "../_shared";
import { DateInput, TimeInput } from "@/components/DateTime";

type Punch = { id: string; source: string; direction: string; local_time: string; counted: boolean; voided: boolean };
type Emp = { id: string; employee_code: string; full_name: string };

/** "2026-11-23T18:05:00" → "06:05 PM" (the punch's own local time). */
const clock = (t: string) => {
  const [h, m] = [+t.slice(11, 13), t.slice(14, 16)];
  return `${String(h % 12 || 12).padStart(2, "0")}:${m} ${h < 12 ? "AM" : "PM"}`;
};

// One click = one HR correction on the day (POST …/overrides), so each asks for a reason.
type Action = { label: string; fields?: Record<string, unknown>; input?: "hours" | "penalty" };
const ACTIONS: Action[] = [
  { label: "Mark Full Day", fields: { status: "present" } },
  { label: "Add Penalty", input: "penalty" },
  { label: "Mark Half Day", fields: { status: "half_day" } },
  { label: "Mark Absent", fields: { status: "absent" } },
  { label: "Add Working Hours", input: "hours" },
  { label: "Mark Week Off", fields: { status: "weekly_off" } },
];

type Ask =
  | { kind: "action"; a: Action }
  | { kind: "punch"; p: Punch; to: "exclude" | "include" | "change_direction" | "void" }
  // A new time for a punch: a manual punch at the new time replaces it (a device punch is excluded, a manual one voided).
  | { kind: "time"; p: Punch; time: string };

/** Minutes between two local times "YYYY-MM-DDTHH:MM…". */
const gap = (a: string, b: string) => Math.round((new Date(b.slice(0, 16)).getTime() - new Date(a.slice(0, 16)).getTime()) / 60000);

/**
 * Attendance log for one employee-day as a side panel: worked and break time on top, the punches of the day before,
 * the day and the day after on a timeline (only the day itself can be changed), and quick HR corrections.
 */
export function AttendanceLog({ employee, date, onClose, onChanged }: { employee: Emp; date: string; onClose: () => void; onChanged?: () => void }) {
  const dates = [addDays(date, -1), date, addDays(date, 1)];
  const day = useApi<any>(`/attendance/employees/${employee.id}/days/${date}`);
  // shortcut: punches are grouped by their local calendar date, not the work date a night shift assigns them to.
  const punches = useApi<{ items: Punch[] }>("/attendance/punches", { employee_id: employee.id, from: dates[0], to: dates[2] });
  const act = useAction();
  const [ask, setAsk] = useState<Ask | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [extra, setExtra] = useState({ hours: "8", penalty: "0.5" });
  // Inline "New Punch" row under the day's punches.
  const [adding, setAdding] = useState<{ dir: string; time: string; date: string } | null>(null);
  const [note, setNote] = useState("");
  // Bumped when a time edit is cancelled, so the inputs go back to the saved times.
  const [ver, setVer] = useState(0);
  const d = day.data;
  const can = !!d?.can?.correct;
  // Placeholders until both calls answer, so nothing pops in on its own.
  const loading = !d || !punches.data;
  const sk = <Skeleton w={70} h={18} />;

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && !ask && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [ask, onClose]);

  // Changes are recalculated in the background: reload now and once more shortly after.
  const done = (msg: string) => (r: unknown) => {
    if (r === undefined) return;
    setAsk(null);
    setNote(msg);
    const reload = () => { day.reload(); punches.reload(); onChanged?.(); };
    reload();
    setTimeout(reload, 3000);
  };
  const confirm = (reason: string) => {
    if (!ask) return;
    if (ask.kind === "action") {
      const fields = ask.a.input === "hours" ? { net_minutes: Math.round(Number(extra.hours) * 60) } : ask.a.input === "penalty" ? { deduction_days: Number(extra.penalty) } : ask.a.fields;
      act.run(() => api(`/attendance/employees/${employee.id}/days/${date}/overrides`, { body: { fields, reason } })).then(done(`${ask.a.label} saved.`));
    } else if (ask.kind === "time") {
      const { p, time } = ask;
      const t = `${time}:00`;
      act.run(async () => {
        await api("/attendance/manual-attendance", {
          body: { branch_id: d.branch.id, work_date: date, reason, entries: [{ employee_id: employee.id, in_time: p.direction === "in" ? t : null, out_time: p.direction === "out" ? t : null }] },
        });
        if (p.source === "manual") await api(`/attendance/manual-punches/${p.id}/void`, { body: { reason } });
        else if (p.counted) await api(`/attendance/punches/${p.id}/adjudications`, { body: { kind: "exclude", reason, new_work_date: null, new_direction: null } });
        return true;
      }).then(done("Punch time changed."));
    } else if (ask.kind === "punch") {
      const { p, to } = ask;
      const call = to === "void"
        ? api(`/attendance/manual-punches/${p.id}/void`, { body: { reason } })
        : api(`/attendance/punches/${p.id}/adjudications`, { body: { kind: to, reason, new_work_date: null, new_direction: to === "change_direction" ? (p.direction === "in" ? "out" : "in") : null } });
      act.run(() => call).then(done("Punch updated."));
    }
  };
  // The manual-punch API wants a reason; who added it and when is in the audit log.
  const addPunch = () => {
    if (!adding?.time || !adding.date) return;
    const t = `${adding.time}:00`;
    const entry = { employee_id: employee.id, in_time: adding.dir === "in" ? t : null, out_time: adding.dir === "out" ? t : null };
    act.run(() => api("/attendance/manual-attendance", { body: { branch_id: d.branch.id, work_date: adding.date, reason: "Added from the attendance log", entries: [entry] } }))
      .then((r) => { if (r !== undefined) setAdding(null); done("Punch added.")(r); });
  };

  const items = (punches.data?.items ?? []).filter((p) => !p.voided).sort((a, b) => a.local_time.localeCompare(b.local_time));
  const title =
    ask?.kind === "action" ? ask.a.label
      : ask?.kind === "time" ? `Change ${ask.p.direction === "in" ? "In" : "Out"} ${clock(ask.p.local_time)} to ${clock(`0000-00-00T${ask.time}`)}`
      : ask?.kind === "punch" ? { exclude: "Exclude punch", include: "Count punch again", change_direction: `Change to ${ask.p.direction === "in" ? "Out" : "In"}`, void: "Remove manual punch" }[ask.to]
          : "";

  return (
    <>
      <div className="drawer-bg" onClick={onClose} aria-hidden />
      <aside className="side-panel" role="dialog" aria-label="Attendance log">
        <header className="side-head">
          <div>
            <b>Attendance Log</b>
            <span className="muted">{employee.employee_code} - {employee.full_name}</span>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </header>
        <div className="side-body">
          <section className="log-insight">
            <div><span className="muted small">Total Working Time</span><b>{loading ? sk : mins(d.net_minutes)}</b></div>
            <div><span className="muted small">Total Break Time</span><b>{loading ? sk : d.break_minutes ? mins(d.break_minutes) : "--"}</b></div>
            <div><span className="muted small">Shift</span><b>{loading ? sk : d.shift?.code ? `${d.shift.code} ${d.shift.start}–${d.shift.end}` : "—"}</b></div>
            <div><span className="muted small">Late / Early</span><b>{loading ? sk : `${d.late_minutes}m / ${d.early_minutes}m`}</b></div>
          </section>
          <ErrorBox error={day.error ?? punches.error ?? (ask ? null : act.error)} />
          {note && <div className="note">{note}</div>}

          {loading ? (
            <div className="stack" aria-busy="true">
              {dates.map((dt) => (
                <div key={dt} className="stack" style={{ gap: 8 }}>
                  <Skeleton w={110} h={22} r={999} />
                  <Skeleton w="70%" h={34} r={8} />
                  <Skeleton w="70%" h={34} r={8} />
                </div>
              ))}
              <Skeleton w="40%" h={16} />
              <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} w={120} h={32} r={8} />)}</div>
            </div>
          ) : (
          <ol className="log-timeline">
            {dates.map((dt) => {
              const here = dt === date;
              const ps = items.filter((p) => p.local_time.slice(0, 10) === dt);
              return (
                <li key={dt} className={here ? "on" : "dim"}>
                  <div className="log-date">
                    <span className="log-dot" />
                    <span className="log-chip">{fmtDate(dt)}</span>
                    {here && d && <Pill value={d.status} />}
                  </div>
                  {ps.length === 0 && <div className="muted small log-none">No punches</div>}
                  {ps.map((p, idx) => {
                    // Break: from a counted Out to the next counted In.
                    const prev = ps.slice(0, idx).filter((x) => x.counted).pop();
                    const brk = p.counted && p.direction === "in" && prev?.direction === "out" ? gap(prev.local_time, p.local_time) : 0;
                    const editable = here && can && p.counted;
                    return (
                    <div key={p.id}>
                    {brk > 0 && <div className="log-break">Break Time : {mins(brk)}</div>}
                    <div className={`log-punch ${p.direction}${p.counted ? "" : " off"}`}>
                      <span className="log-dir"><Icon name={p.direction === "in" ? "login" : "logout"} />{p.direction === "in" ? "In" : "Out"}</span>
                      {editable ? (
                        <TimeInput key={`${p.id}-${ver}`} className="log-time" aria-label={`${p.direction} time`} title={p.source}
                          defaultValue={p.local_time.slice(11, 16)}
                          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                          onBlur={(e) => { const v = e.target.value; if (v && v !== p.local_time.slice(11, 16)) setAsk({ kind: "time", p, time: v }); }} />
                      ) : (
                        <span className="log-time" title={p.counted ? p.source : "Excluded"}>{clock(p.local_time)}</span>
                      )}
                      {here && can && (
                        <div className="menu-wrap">
                          <button className="btn icon" aria-label="Punch actions" onClick={() => setMenu(menu === p.id ? null : p.id)}><Icon name="more_horiz" /></button>
                          {menu === p.id && (
                            <div className="card menu" style={{ right: 0, width: 190 }} onMouseLeave={() => setMenu(null)}>
                              <button className="menu-item" onClick={() => { setMenu(null); setAsk({ kind: "punch", p, to: p.counted ? "exclude" : "include" }); }}>{p.counted ? "Exclude" : "Count again"}</button>
                              <button className="menu-item" onClick={() => { setMenu(null); setAsk({ kind: "punch", p, to: "change_direction" }); }}>Change to {p.direction === "in" ? "Out" : "In"}</button>
                              {p.source === "manual" && <button className="menu-item" onClick={() => { setMenu(null); setAsk({ kind: "punch", p, to: "void" }); }}>Remove</button>}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    </div>
                    );
                  })}
                  {here && can && d?.branch?.id && (adding ? (
                    <div className="log-new">
                      <b className="small">New Punch · <button type="button" className="btn link" title="Switch In / Out" onClick={() => setAdding({ ...adding, dir: adding.dir === "in" ? "out" : "in" })}>{adding.dir === "in" ? "In" : "Out"}</button></b>
                      <div className="log-new-row">
                        <TimeInput aria-label="Punch time" value={adding.time} onChange={(e) => setAdding({ ...adding, time: e.target.value })} />
                        <DateInput aria-label="Work date" value={adding.date} onChange={(e) => setAdding({ ...adding, date: e.target.value })} />
                        <button className="btn icon ok" aria-label="Save punch" disabled={act.busy} onClick={addPunch}><Icon name="check" /></button>
                        <button className="btn icon no" aria-label="Cancel" onClick={() => setAdding(null)}><Icon name="close" /></button>
                      </div>
                    </div>
                  ) : (
                    // Next punch alternates: after an In comes an Out.
                    <div className="log-add"><button className="btn main icon" aria-label="Add punch" onClick={() => setAdding({ dir: ps.filter((p) => p.counted).length % 2 ? "out" : "in", time: "", date })}><Icon name="add" /></button></div>
                  ))}
                </li>
              );
            })}
          </ol>
          )}

          {!loading && can && (
            <section className="log-actions">
              <h4>Quick Actions</h4>
              <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
                {ACTIONS.map((a) => <Button key={a.label} onClick={() => setAsk({ kind: "action", a })}>{a.label}</Button>)}
                <Button disabled title="Arrives with the leave module">Use Leave</Button>
              </div>
            </section>
          )}
        </div>
      </aside>

      <ReasonDialog open={!!ask} title={title} busy={act.busy} error={act.error} onClose={() => { if (ask?.kind === "time") setVer((v) => v + 1); setAsk(null); }} onConfirm={confirm}>
        {ask?.kind === "action" && ask.a.input === "hours" && (
          <Field label="Working hours for the day" name="fields.net_minutes" error={act.error}>
            <input type="number" min={0} max={24} step={0.25} value={extra.hours} onChange={(e) => setExtra({ ...extra, hours: e.target.value })} />
          </Field>
        )}
        {ask?.kind === "action" && ask.a.input === "penalty" && (
          <Field label="Deduct" name="fields.deduction_days" error={act.error}>
            <Select value={extra.penalty} onChange={(v) => setExtra({ ...extra, penalty: v })} options={[{ value: "0.5", label: "Half day" }, { value: "1", label: "Full day" }]} />
          </Field>
        )}
      </ReasonDialog>
    </>
  );
}
