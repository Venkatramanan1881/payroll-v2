"use client";
import Link from "next/link";
import { Bars, Card, ErrorBox, Icon, PageHead, Skeleton, Table } from "@/components/ui";
import { today, useAccess, useApi, useCan } from "@/lib/hooks";
import { addDays } from "./attendance/_shared";

type Row = { branch: { id: string; short_code: string; name: string } | null; present: number; absent: number; late: number; on_leave: number; missed_punches: number };
type Dash = { date: string; branches: Row[]; pending_approvals: { punch_reviews: number; regularisations: number }; devices_offline: number };
type Named = { id: string | null; name: string | null; count: number };
type Summary = { total: number; by_status: Record<string, number>; by_department: Named[]; by_branch: Named[] };
type DayRow = { work_date: string; status: string; late_minutes: number };

const PRESENT = ["present", "half_day"];
const ABSENT = ["absent", "absent_pending"];

function Kpi({ l, v, i, sub, href, loading }: { l: string; v: React.ReactNode; i: string; sub?: string; href?: string; loading?: boolean }) {
  const body = (
    <div className="card kpi">
      <div className="kpi-top">
        <span>{l}</span>
        <span className="tile"><Icon name={i} fill /></span>
      </div>
      <div className="v">{loading ? <Skeleton w={64} h={26} /> : v}</div>
      {sub && <div className="muted small">{loading ? <Skeleton w={90} h={12} /> : sub}</div>}
    </div>
  );
  return href ? <Link href={href} style={{ color: "inherit", textDecoration: "none" }}>{body}</Link> : body;
}

/** Attendance rate per day: one bar each, hover for the counts. */
function Trend({ rows, from }: { rows: DayRow[]; from: string }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i)).map((date) => {
    const r = rows.filter((x) => x.work_date === date);
    const present = r.filter((x) => PRESENT.includes(x.status)).length;
    const absent = r.filter((x) => ABSENT.includes(x.status)).length;
    const late = r.filter((x) => x.late_minutes > 0).length;
    const base = present + absent;
    return { date, present, absent, late, rate: base ? Math.round((present / base) * 100) : null };
  });
  return (
    <div className="trend" role="img" aria-label="Attendance rate for the last 7 days">
      {days.map((d) => {
        const label = new Date(d.date + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "2-digit" });
        return (
          <div key={d.date} className="trend-col" title={d.rate == null ? `${label}: no attendance calculated` : `${label}: ${d.rate}% · ${d.present} present · ${d.absent} absent · ${d.late} late`}>
            <b className="small">{d.rate == null ? "—" : `${d.rate}%`}</b>
            <div className="trend-track"><span style={{ height: `${d.rate ?? 0}%` }} /></div>
            <span className="muted small">{label}</span>
          </div>
        );
      })}
    </div>
  );
}

export default function Dashboard() {
  const access = useAccess();
  const can = useCan();
  const day = today();
  const from = addDays(day, -6);
  const dash = useApi<Dash>(can("dashboard.attendance") ? "/attendance/dashboard/attendance" : null);
  const people = useApi<Summary>(can("employee.view") ? "/employees/summary" : null);
  const week = useApi<{ rows: DayRow[] }>(can("report.r1") ? "/attendance/reports/r1" : null, { from, to: day });
  // shortcut: counts are the first page of each list (enough for a badge); add count endpoints if queues grow past it.
  const shiftReq = useApi<{ items: unknown[] }>(can("attendance.shift_swap.approve") ? "/attendance/shift-requests" : null, { state: "pending" });
  const statusReq = useApi<{ items: unknown[] }>(can("employee.status.approve") ? "/status-requests" : null, { state: "pending" });

  const d = dash.data;
  const sum = (k: keyof Row) => (d?.branches ?? []).reduce((n, r) => n + (Number(r[k]) || 0), 0);
  const marked = sum("present") + sum("absent");
  const rate = marked ? `${Math.round((sum("present") / marked) * 100)}%` : "—";
  const s = people.data;
  const n = (...k: string[]) => k.reduce((t, x) => t + (s?.by_status[x] ?? 0), 0);

  const pending = [
    { l: "Punch reviews", v: d?.pending_approvals.punch_reviews, i: "rule", href: "/attendance/reviews", on: can("dashboard.attendance") },
    { l: "Regularisations", v: d?.pending_approvals.regularisations, i: "assignment_turned_in", href: "/attendance/regularisations", on: can("dashboard.attendance") },
    { l: "Shift requests", v: shiftReq.data?.items.length, i: "swap_horiz", href: "/attendance/shift-requests", on: can("attendance.shift_swap.approve") },
    { l: "Status requests", v: statusReq.data?.items.length, i: "badge", href: "/employees/status-requests", on: can("employee.status.approve") },
  ].filter((p) => p.on);

  const quick = [
    { l: "Daily attendance", i: "today", href: "/attendance/days", on: can("attendance.day.view") },
    { l: "Manual attendance", i: "edit_calendar", href: "/attendance/manual", on: can("attendance.punch.manual") },
    { l: "Roster", i: "calendar_view_week", href: "/attendance/roster", on: can("attendance.roster.view") },
    { l: "Reports", i: "summarize", href: "/attendance/reports", on: can("attendance.day.view") },
    { l: "Bulk import", i: "upload_file", href: "/employees/imports", on: can("employee.bulk_import") },
  ].filter((q) => q.on);

  const nothing = !can("dashboard.attendance") && !can("employee.view");
  return (
    <>
      <PageHead title="Overview" sub={`${access.org.name} · ${d?.date ?? "today"}`} />
      <ErrorBox error={dash.error ?? people.error ?? week.error} />
      {nothing ? (
        <Card>
          <p className="muted">Pick a section from the left rail to get started.</p>
        </Card>
      ) : (
        <div className="stack">
          <div className="grid3 kpis4">
            {can("employee.view") && <Kpi l="Employees" v={s?.total ?? 0} i="group" sub={`${n("active")} active · ${n("probation", "notice")} probation / notice`} href="/employees" loading={!s} />}
            {can("dashboard.attendance") && (
              <>
                <Kpi l="Attendance today" v={rate} i="percent" sub={`${sum("present")} present of ${marked} marked`} loading={dash.loading} />
                <Kpi l="Absent today" v={sum("absent")} i="person_off" sub={`${sum("missed_punches")} missed punches`} href="/attendance/exceptions" loading={dash.loading} />
                <Kpi l="Late today" v={sum("late")} i="schedule" sub={`${d?.devices_offline ?? 0} devices offline`} loading={dash.loading} />
              </>
            )}
          </div>

          <div className="halves">
            {can("report.r1") && (
              <Card title="Attendance, last 7 days" actions={<Link className="btn link" href="/attendance/reports">Open report</Link>}>
                {week.data ? <Trend rows={week.data.rows} from={from} /> : <Skeleton h={180} r={8} />}
              </Card>
            )}
            {pending.length > 0 && (
              <Card title="Waiting for action">
                <div className="dash-list">
                  {pending.map((p) => (
                    <Link key={p.l} href={p.href} className="dash-item">
                      <span className="tile"><Icon name={p.i} fill /></span>
                      <span>{p.l}</span>
                      <b>{p.v === undefined ? <Skeleton w={24} h={16} /> : p.v}</b>
                      <Icon name="chevron_right" />
                    </Link>
                  ))}
                </div>
              </Card>
            )}
          </div>

          {s && (
            <div className="halves">
              <Bars title="Headcount by department" items={s.by_department.map((x) => ({ label: x.name ?? "No department", value: x.count }))} />
              <Bars title="Headcount by branch" items={s.by_branch.map((x) => ({ label: x.name ?? "No branch", value: x.count }))} />
            </div>
          )}

          {can("dashboard.attendance") && (
            <Card title="Today by branch" pad={false}>
              <Table fill={false} search={false} exports={false}
                rows={d?.branches}
                empty="No attendance calculated for today yet."
                cols={[
                  { h: "Branch", c: (r) => (r.branch ? `${r.branch.short_code} · ${r.branch.name}` : "—") },
                  { h: "Present", c: (r) => r.present, right: true },
                  { h: "Absent", c: (r) => r.absent, right: true },
                  { h: "Late", c: (r) => r.late, right: true },
                  { h: "Missed punches", c: (r) => r.missed_punches, right: true },
                ]}
              />
            </Card>
          )}

          {quick.length > 0 && (
            <Card title="Quick actions">
              <div className="dash-quick">
                {quick.map((q) => (
                  <Link key={q.l} href={q.href} className="dash-item">
                    <span className="tile"><Icon name={q.i} fill /></span>
                    <span>{q.l}</span>
                  </Link>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
