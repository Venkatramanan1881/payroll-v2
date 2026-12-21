"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { Button, Card, ErrorBox, Field, fmtDate, Icon, Loading, mins, Modal, PageHead, RowFilterCol, Select, Tabs, TabTools, useDraft, useRowFilters } from "@/components/ui";
import { api } from "@/lib/api";
import { today, useAction, useApi, useCan } from "@/lib/hooks";
import { useBranches } from "@/lib/lookups";
import { addDays } from "../_shared";
import { PunchList } from "../punches/PunchList";
import { ReviewList } from "../reviews/ReviewList";
import { ManualChanges } from "../manual/ManualChanges";
import { AttendanceLog } from "../days/AttendanceLog";
import { ImportPanel } from "../_import";
import { DateInput } from "@/components/DateTime";
import { DailyList } from "./DailyList";

type Outcome = "present" | "informed_leave" | "uninformed_leave" | "permission" | "mark" | "half_day" | "accepted" | "flagged";
type Item = {
  employee: { id: string; employee_code: string; full_name: string };
  employee_id: string; work_date: string; status: string; kind: "absent" | "late_early" | "punch";
  branch: { id: string; name: string; short_code: string }; department: string | null;
  shift: { code?: string; start?: string; end?: string } | null;
  first_in: string | null; last_out: string | null; net_minutes: number | null;
  late_minutes: number; early_minutes: number; late_mark: boolean; early_mark: boolean; flags: string[];
  permissions_left: number | null; suggested: Outcome;
  /** Every punch of the day in local time (days calculated before this was stored have none). */
  punches?: { at: string; dir: "in" | "out" | "untagged" }[] | null;
  review: { id: string; outcome: Outcome; note: string | null; reviewed_at: string; reviewed_by: string | null; leave_type_id: string | null } | null;
  /** Days left this leave year per paid leave type id. */
  leave_left: Record<string, number>;
};
type LeaveType = { id: string; code: string; name: string; paid: boolean; negative_allowed: number };
type Result = { saved: number; unchanged: number; remaining: number; failed: { employee_id: string; work_date: string; code: string; message: string }[] };

const isLate = (i: Item) => i.late_minutes > 0 || i.early_minutes > 0 || i.late_mark || i.early_mark;

/** The punch cases of the Punch review tab, in order: a day goes in the first whose flags it has. */
type CaseId = "missed" | "breaks" | "shift" | "check" | "short";
const CASES: { id: CaseId; title: string; about: string; flags: string[]; bulk: Outcome[] }[] = [
  { id: "missed", title: "Missed punches", flags: ["missed_punch", "session_too_long", "auto_check_out"], bulk: ["present", "half_day"],
    about: "Only a check-in or only a check-out, an odd number of punches, a gap too long to be one session, or a check-out added automatically. Present if the person worked; Edit punches to add the missing one." },
  { id: "breaks", title: "More punches than breaks, and long breaks", flags: ["extra_breaks", "too_many_punches", "excess_break", "break_outside_window"], bulk: ["flagged", "half_day"],
    about: "Out and back in more often than the shift has breaks, more punches than the day allows, a break longer than allowed, or a break outside its set time." },
  { id: "shift", title: "Shift not found", flags: ["shift_not_detected", "no_roster", "window_overlap"], bulk: ["flagged"],
    about: "No roster for the day, no shift matched the punches, or the punch fell between two shifts. Fix the roster, or flag it." },
  { id: "check", title: "Punches to check", flags: ["flagged_punch", "untagged_punch", "after_shop_closed", "held_check_in", "unapproved_exit", "early_arrival_over", "punched_on_leave"], bulk: ["flagged"],
    about: "A punch held for review (location, device clock), without in / out, after the shop closed, left without approval, came in too early, or punched on a leave day." },
  { id: "short", title: "Short hours and unpaid minutes", flags: [], bulk: ["half_day", "flagged"],
    about: "Punches are complete but the hours fall short, so the day is a half day or minutes are cut." },
];
const caseOf = (i: Item): CaseId => CASES.find((c) => c.flags.some((f) => i.flags.includes(f)))?.id ?? "short";

/** What the row is about, for the Issue filter. */
const issue = (i: Item) =>
  i.kind === "absent" ? "Absent"
    : i.kind === "late_early" ? (i.late_minutes > 0 && i.early_minutes > 0 ? "Late and early" : i.late_minutes > 0 ? "Late check-in" : "Early check-out")
      : CASES.find((c) => c.id === caseOf(i))!.title;

const LABEL: Record<Outcome, string> = {
  present: "Present", informed_leave: "Informed leave", uninformed_leave: "Uninformed leave", permission: "Permission",
  mark: "Late / early mark", half_day: "Half day", accepted: "Accept as is", flagged: "Flag",
};
const CHOICES: Record<Item["kind"], Outcome[]> = {
  // Present: worked, but no punch reached the system.
  absent: ["present", "informed_leave", "uninformed_leave"],
  // A late check-in or early check-out becomes a permission or half a day.
  late_early: ["permission", "half_day"],
  // Present: the person worked the day (a punch was missed). Flag: keep the calculation and list the day as an
  // irregular punch to follow up; a punch issue is never accepted silently.
  punch: ["present", "flagged", "half_day", "informed_leave", "uninformed_leave"],
};
/** The choices a row offers: a punch issue on a late or early day can also be a permission; a day reviewed
 *  earlier as "Accept as is" keeps that choice on screen. */
const choices = (i: Item): Outcome[] => {
  const base = i.kind === "punch" && isLate(i) ? ["permission" as Outcome, ...CHOICES.punch] : CHOICES[i.kind];
  return i.review?.outcome === "accepted" && !base.includes("accepted") ? [...base, "accepted"] : base;
};
const BAD: Outcome[] = ["uninformed_leave", "mark"];

// What the day calculation flagged, in plain words.
const FLAGS: Record<string, string> = {
  missed_punch: "Missed punch", auto_check_out: "Checked out automatically", flagged_punch: "Punch waiting in Punch reviews",
  untagged_punch: "Punch without in/out", session_too_long: "Session too long", too_many_punches: "Too many punches",
  extra_breaks: "More punches than the shift's breaks", excess_break: "Break too long", break_outside_window: "Break outside its time",
  punched_on_leave: "Punched on a leave day",
  held_check_in: "Check-in held", unapproved_exit: "Left without approval", window_overlap: "Shift windows overlap",
  early_arrival_over: "Came in too early", shop_closed: "Checked out at shop close", after_shop_closed: "Punched after shop closed",
  shift_not_detected: "Shift not detected", no_roster: "No roster",
};

const time = (t: string | null) => (t ? new Date(t).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "—");
const key = (i: Item) => i.employee_id + i.work_date;
const days = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** The leave an informed leave uses by default: the first paid type with a day left, else the first unpaid one. */
const defaultLeave = (i: Item, types: LeaveType[]) =>
  (types.find((t) => t.paid && (i.leave_left[t.id] ?? 0) - 1 >= -t.negative_allowed) ?? types.find((t) => !t.paid) ?? types[0])?.id ?? "";

/** What happened on the day, in one line. */
function facts(i: Item) {
  const bits: string[] = [];
  if (i.kind !== "absent") bits.push(`In ${time(i.first_in)} · Out ${time(i.last_out)} · ${mins(i.net_minutes)}`);
  if (i.kind === "punch" && i.punches?.length) bits.push(`${i.punches.length} punch${i.punches.length === 1 ? "" : "es"}: ${i.punches.map((p) => p.at + (p.dir === "in" ? " in" : p.dir === "out" ? " out" : "")).join(", ")}`);
  if (i.late_minutes > 0) bits.push(`Late ${i.late_minutes}m`);
  if (i.early_minutes > 0) bits.push(`Left ${i.early_minutes}m early`);
  i.flags.map((f) => FLAGS[f]).filter(Boolean).forEach((f) => bits.push(f));
  return bits.join(" · ");
}

/** One row's choice: a radio pill per outcome the kind allows. */
function Choice({ item, value, onChange }: { item: Item; value: Outcome; onChange: (o: Outcome) => void }) {
  return (
    <div className="rv-radios" role="radiogroup" aria-label={`Outcome for ${item.employee.full_name}`}>
      {choices(item).map((o) => (
        <label key={o} className={`rv-radio${value === o ? " on" : ""}${BAD.includes(o) ? " bad" : ""}`}>
          <input type="radio" name={key(item)} checked={value === o} onChange={() => onChange(o)} />
          {LABEL[o]}
          {o === "permission" && item.permissions_left != null && <span className="muted small"> ({item.permissions_left} left)</span>}
        </label>
      ))}
    </div>
  );
}

/** Daily review: one day's exceptions (usually yesterday) with an outcome preselected for each; Submit saves them
 *  all. When nothing is left to review, it moves on to Daily attendance. No daily finalising: days stay open until
 *  the monthly lock before payroll. */
// useSearchParams needs a Suspense boundary.
export default function DailyReviewPage() {
  return <Suspense><DailyReview /></Suspense>;
}

function DailyReview() {
  const can = useCan();
  const router = useRouter();
  const branches = useBranches();
  // ?date= opens that day (the links after an import do).
  const asked = useSearchParams().get("date");
  const [f, setF] = useState({ date: asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : addDays(today(), -1), branch_id: "", show: "open" });
  // Filters apply on Submit.
  const dr = useDraft(f, setF);
  const punchView = f.show === "punch_reviews" || f.show === "punches" || f.show === "manual";
  const list = useApi<{ date: string; open: number; items: Item[]; leave_types: LeaveType[] }>(can("attendance.regularisation.approve") && !punchView ? "/attendance/review" : null, f);
  const act = useAction();
  const [pick, setPick] = useState<Record<string, Outcome>>({});
  // The leave type each informed leave uses up (when the organisation has leave types).
  const [leavePick, setLeavePick] = useState<Record<string, string>>({});
  const types = list.data?.leave_types ?? [];
  // Rows ticked for a bulk change; the section's buttons then apply to them only.
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Item | null>(null);
  const [done, setDone] = useState<Result | null>(null);
  // Upload attendance from here: the review is the next step after an import.
  const [importing, setImporting] = useState(false);
  const closeImport = () => { setImporting(false); list.reload(); };
  useEffect(() => { setPick({}); setLeavePick({}); setSel(new Set()); }, [list.data]);

  const items = list.data?.items;
  // A choice this kind no longer offers (an earlier "mark"): kept on a reviewed day, replaced on an open one.
  const fallback = (i: Item): Outcome =>
    choices(i).includes(i.suggested) ? i.suggested : i.kind === "late_early" ? ((i.permissions_left ?? 0) > 0 ? "permission" : "half_day") : i.kind === "punch" ? "flagged" : CHOICES[i.kind][0];
  const value = (i: Item): Outcome => pick[key(i)] ?? i.review?.outcome ?? fallback(i);
  const leaveOf = (i: Item) => (value(i) !== "informed_leave" || !types.length ? null : leavePick[key(i)] ?? i.review?.leave_type_id ?? defaultLeave(i, types));
  type Tab = "leave" | "late" | "punch";
  const [tab, setTab] = useState<Tab>("leave");
  const tabOf = (i: Item): Tab => (i.kind === "absent" ? "leave" : i.kind === "late_early" ? "late" : "punch");
  const inTab = (i: Item) => tabOf(i) === tab;
  const counts = useMemo(() => {
    const c = { leave: 0, late: 0, punch: 0 };
    (items ?? []).forEach((i) => c[tabOf(i)]++);
    return c;
  }, [items]);
  // Open on the first tab with something in it.
  useEffect(() => {
    if (items?.length && !counts[tab]) setTab((["leave", "late", "punch"] as Tab[]).find((t) => counts[t]) ?? "leave");
  }, [items]);
  // Column filters over the tab's rows; the bulk buttons and Submit work on the rows that pass.
  const rf = useRowFilters<Item>((items ?? []).filter(inTab), [
    { label: "Employee", get: (i) => i.employee.full_name },
    { label: "Branch", get: (i) => i.branch.name },
    { label: "Department", get: (i) => i.department },
    { label: "Issue", get: issue },
    { label: "Decision", get: (i) => LABEL[value(i)] },
    { label: "Reviewed", get: (i) => (i.review ? "Reviewed" : "Not reviewed") },
  ] satisfies RowFilterCol<Item>[]);
  const groups: Record<Item["kind"], Item[]> = { absent: [], late_early: [], punch: [] };
  rf.filtered.forEach((i) => groups[i.kind].push(i));
  const byCase = (id: CaseId) => groups.punch.filter((i) => caseOf(i) === id);
  const setAll = (rows: Item[], o: Outcome) => setPick((p) => ({ ...p, ...Object.fromEntries(rows.filter((r) => choices(r).includes(o)).map((r) => [key(r), o])) }));
  // Each tab submits its own shown rows: open ones always, reviewed ones only when changed.
  const toSend = rf.filtered.filter((i) => !i.review || value(i) !== i.review.outcome || (leaveOf(i) ?? null) !== (i.review.leave_type_id ?? null));
  const leaveCount = counts.leave, lateCount = counts.late, punchCount = counts.punch;
  const tabCount = counts[tab];

  const submit = () =>
    act.run(() => api<Result>("/attendance/review", { body: { items: toSend.map((i) => ({ employee_id: i.employee_id, work_date: i.work_date, outcome: value(i), leave_type_id: leaveOf(i) || undefined })) } })).then((r) => {
      if (!r) return;
      setDone(r);
      if (r.remaining === 0 && r.failed.length === 0) router.push(`/attendance/days?date=${f.date}`);
      else {
        // This tab done: on to the other one.
        if (r.failed.length === 0) setTab(tab === "leave" ? "late" : tab === "late" ? "punch" : "leave");
        list.reload();
      }
    });

  if (!can("attendance.regularisation.approve")) {
    return (
      <>
        <PageHead title="Daily review" />
        <Card><p className="muted">You don't review attendance exceptions. <Link href="/attendance/days">Daily attendance</Link> shows every day.</p></Card>
      </>
    );
  }

  const tick = (k: string) => setSel((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const section = (title: string, rows: Item[], bulk: Outcome[], about?: string) => {
    if (!rows.length) return false;
    const chosen = rows.filter((r) => sel.has(key(r)));
    const all = chosen.length === rows.length;
    const tickAll = () => setSel((s) => { const n = new Set(s); rows.forEach((r) => (all ? n.delete(key(r)) : n.add(key(r)))); return n; });
    const apply = (o: Outcome) => {
      setAll(chosen.length ? chosen : rows, o);
      if (chosen.length) setSel((s) => { const n = new Set(s); chosen.forEach((r) => n.delete(key(r))); return n; });
    };
    return (
      <Card
        title={
          <label className="row" style={{ gap: 10, cursor: "pointer" }}>
            <input type="checkbox" className="rv-check" aria-label={`Select all ${title.toLowerCase()}`} checked={all}
              ref={(el) => { if (el) el.indeterminate = chosen.length > 0 && !all; }} onChange={tickAll} />
            <span>{title} <span className="muted">({chosen.length ? `${chosen.length} of ${rows.length} selected` : rows.length})</span></span>
          </label>
        }
        actions={
          <div className="row">
            {bulk.map((o) => (
              <Button key={o} className={BAD.includes(o) ? "danger" : ""} onClick={() => apply(o)}>
                {chosen.length ? `${LABEL[o]} for ${chosen.length}` : `All ${LABEL[o].toLowerCase()}`}
              </Button>
            ))}
            {chosen.length > 0 && <Button kind="link" onClick={() => setSel((s) => { const n = new Set(s); chosen.forEach((r) => n.delete(key(r))); return n; })}>Clear</Button>}
          </div>
        }>
        {about && <p className="muted small" style={{ margin: "0 0 8px" }}>{about}</p>}
        <div className="rv-list">
          {rows.map((i) => (
            <div key={key(i)} className={`rv-row${sel.has(key(i)) ? " picked" : ""}`}>
              <input type="checkbox" className="rv-check" aria-label={`Select ${i.employee.full_name}`} checked={sel.has(key(i))} onChange={() => tick(key(i))} />
              <div className="rv-who">
                <b>{i.employee.full_name}</b>
                <span className="muted small">{[i.employee.employee_code, i.branch.name, i.department].filter(Boolean).join(" · ")}</span>
                {facts(i) && <span className="small">{facts(i)}</span>}
                {i.review && <span className="muted small">Reviewed: {LABEL[i.review.outcome]}{i.review.reviewed_by ? ` by ${i.review.reviewed_by}` : ""}</span>}
              </div>
              <div className="rv-act">
                <Choice item={i} value={value(i)} onChange={(o) => setPick({ ...pick, [key(i)]: o })} />
                {leaveOf(i) !== null && (
                  <div className="rv-leave" aria-label={`Leave used by ${i.employee.full_name}`}>
                    <Select
                      value={leaveOf(i)!}
                      onChange={(v) => setLeavePick({ ...leavePick, [key(i)]: v })}
                      options={types.map((t) => ({ value: t.id, label: t.paid ? `${t.code} · ${days(i.leave_left[t.id] ?? 0)} left` : `${t.code} · unpaid` }))}
                    />
                  </div>
                )}
                <Button icon="edit_calendar" onClick={() => setOpen(i)} title="Open the day's punches on the right to add, change or remove them">Edit punches</Button>
              </div>
            </div>
          ))}
        </div>
      </Card>
    );
  };

  return (
    <>
      <PageHead title="Daily review" sub="Exceptions for the day: absences, late check-ins and early check-outs, and punch issues (missed punches, more punches than breaks, long breaks). Normal days, leave and permissions are not shown.">
        {can("attendance.punch.import") && <Button kind="main" icon="upload_file" onClick={() => setImporting(true)}>Upload attendance</Button>}
        <Link className="btn" href={`/attendance/days?date=${f.date}`}><Icon name="calendar_month" /> Daily attendance</Link>
      </PageHead>
      {importing && (
        <Modal open wide title="Upload attendance" onClose={closeImport}>
          <ImportPanel kind="punch" next={<Button kind="main" icon="fact_check" onClick={closeImport}>Review now</Button>} />
        </Modal>
      )}
      <TabTools>
        <Field label="Date"><DateInput value={dr.draft.date} max={today()} onChange={(e) => dr.setDraft({ ...dr.draft, date: e.target.value })} /></Field>
        <Field label="Branch"><Select value={dr.draft.branch_id} onChange={(v) => dr.setDraft({ ...dr.draft, branch_id: v })} options={branches.options} placeholder="Any" /></Field>
        <Field label="Show">
          <Select value={dr.draft.show} onChange={(v) => dr.setDraft({ ...dr.draft, show: v || "open" })} options={[
            { value: "open", label: "Exceptions to review" },
            { value: "all", label: "All exceptions, with reviewed" },
            ...(can("attendance.punch.review") ? [{ value: "punch_reviews", label: "Punch reviews" }] : []),
            ...(can("attendance.punch.view") ? [{ value: "punches", label: "All punches" }] : []),
            ...(can("attendance.punch.manual") ? [{ value: "manual", label: "Manual entries and overrides" }] : []),
          ]} />
        </Field>
        {dr.submit}
      </TabTools>
      <ErrorBox error={list.error ?? act.error} />
      {done && (
        <div className="note">
          Saved {done.saved}{done.unchanged ? `, ${done.unchanged} unchanged` : ""}. {done.remaining} still to review on this date.
          {done.failed.length > 0 && <ul>{done.failed.map((x) => <li key={x.employee_id + x.work_date}>{x.message}</li>)}</ul>}
        </div>
      )}
      {f.show === "punch_reviews" ? (
        <ReviewList date={f.date} branch={f.branch_id || undefined} />
      ) : f.show === "manual" ? (
        <ManualChanges date={f.date} branch={f.branch_id || undefined} />
      ) : f.show === "punches" ? (
        <PunchList date={f.date} branch={f.branch_id || undefined} />
      ) : !items ? (
        <Loading table />
      ) : items.length === 0 ? (
        <Card>
          <div className="empty">
            <span className="tile"><Icon name="task_alt" /></span>
            <p className="muted">No exceptions to review for {fmtDate(f.date)}.</p>
            <Link className="btn main" href={`/attendance/days?date=${f.date}`}>View daily attendance</Link>
          </div>
        </Card>
      ) : (
        <div className="stack">
          <Tabs value={tab} onChange={setTab} tabs={[
            { value: "leave", label: `Leave review (${leaveCount})` },
            { value: "late", label: `Late & early review (${lateCount})` },
            { value: "punch", label: `Punch review (${punchCount})` },
          ]} />
          {tabCount > 0 && rf.bar}
          {tabCount > 0 && !rf.filtered.length && <Card><p className="muted">Nothing matches the filters. <button type="button" className="btn link" onClick={rf.clear}>Clear filters</button></p></Card>}
          {tab === "leave" ? (
            leaveCount ? section("Absentees", groups.absent, ["present", "informed_leave", "uninformed_leave"]) : <Card><p className="muted">No absentees on {fmtDate(f.date)}.</p></Card>
          ) : tab === "late" ? (
            lateCount ? section("Late check-in and early check-out", groups.late_early, ["permission", "half_day"])
              : <Card><p className="muted">No late check-ins or early check-outs on {fmtDate(f.date)}.</p></Card>
          ) : punchCount ? (
            <>{CASES.map((c) => <div key={c.id} style={{ display: "contents" }}>{section(c.title, byCase(c.id), c.bulk, c.about)}</div>)}</>
          ) : (
            <Card><p className="muted">No punch issues on {fmtDate(f.date)}: every day has a check-in and check-out within its breaks.</p></Card>
          )}
          <div className="rv-submit">
            <span className="muted small">{list.data!.open} to review on this date · {toSend.length} to save in this tab</span>
            <Button kind="main" icon="check" disabled={act.busy || toSend.length === 0} onClick={submit}>
              {act.busy ? "Saving…" : `Submit ${toSend.length}`}
            </Button>
          </div>
        </div>
      )}
      {!punchView && list.data && (
        <DailyList date={list.data.date ?? f.date} branchId={f.branch_id} outcome={(i) => value(i as Item)} version={list.data} />
      )}
      {open && <AttendanceLog employee={open.employee} date={open.work_date} onClose={() => setOpen(null)} onChanged={list.reload} />}
    </>
  );
}
