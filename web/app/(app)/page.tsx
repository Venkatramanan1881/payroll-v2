"use client";
import Link from "next/link";
import { Card, Code, ErrorBox, Icon, PageHead, Pill, Skeleton, Table } from "@/components/ui";
import { today, useAccess, useApi, useCan } from "@/lib/hooks";

type Row = { present: number; absent: number; late: number; missed_punches: number };
type Dash = { date: string; branches: Row[] };
type Issue = Record<string, unknown>;

function Kpi({ l, v, i, href, loading }: { l: string; v: React.ReactNode; i: string; href?: string; loading?: boolean }) {
  const body = (
    <div className="card kpi">
      <div className="kpi-top">
        <span>{l}</span>
        <span className="tile"><Icon name={i} fill /></span>
      </div>
      <div className="v">{loading ? <Skeleton w={64} h={26} /> : v}</div>
    </div>
  );
  return href ? <Link href={href} style={{ color: "inherit", textDecoration: "none" }}>{body}</Link> : body;
}

const tags = (s: unknown) => (s ? <span className="row" style={{ gap: 4, flexWrap: "wrap" }}>{String(s).split(/,\s*/).map((f) => <Pill key={f} value={f} />)}</span> : "—");

/** Today at a glance: four counts (one call), then who is absent or irregular today (one call). */
export default function Overview() {
  const access = useAccess();
  const can = useCan();
  const day = today();
  const dash = useApi<Dash>(can("dashboard.attendance") ? "/attendance/dashboard/attendance" : null);
  const list = useApi<{ rows: Issue[] }>(can("report.r1") ? "/attendance/reports/absentees" : null, { from: day, to: day });

  const sum = (k: keyof Row) => (dash.data?.branches ?? []).reduce((n, r) => n + (Number(r[k]) || 0), 0);
  const report = "/attendance/reports?report=absentees";

  if (!can("dashboard.attendance") && !can("report.r1"))
    return (
      <>
        <PageHead title="Overview" sub={access.org.name} />
        <Card><p className="muted">Pick a section from the left rail to get started.</p></Card>
      </>
    );

  return (
    <>
      <PageHead title="Overview" sub={`${access.org.name} · today`} />
      <ErrorBox error={dash.error ?? list.error} />
      <div className="stack">
        {can("dashboard.attendance") && (
          <div className="grid3 kpis4">
            <Kpi l="Present" v={sum("present")} i="how_to_reg" loading={dash.loading} />
            <Kpi l="Absent" v={sum("absent")} i="person_off" href={report} loading={dash.loading} />
            <Kpi l="Late" v={sum("late")} i="schedule" href={report} loading={dash.loading} />
            <Kpi l="Missed punch" v={sum("missed_punches")} i="fingerprint" href={report} loading={dash.loading} />
          </div>
        )}
        {can("report.r1") && (
          <Card title="Absent and irregular today" pad={false}>
            <Table fill={false} exports={false}
              rows={list.error ? [] : list.data?.rows}
              empty="No absentees or irregular attendance today."
              cols={[
                { h: "Type", c: (r) => <Pill value={String(r.category)} /> },
                { h: "Code", c: (r) => <Code>{String(r.employee_code)}</Code> },
                { h: "Employee", c: (r) => String(r.full_name ?? "") },
                { h: "Issues", c: (r) => tags(r.issues) },
                { h: "Branch", c: (r) => String(r.branch ?? "—") },
                { h: "Shift", c: (r) => String(r.shift ?? "—") },
                { h: "First in", c: (r) => String(r.first_in ?? "—") },
              ]}
            />
            <div style={{ padding: "10px 16px" }}><Link href={report}>Open the full report →</Link></div>
          </Card>
        )}
      </div>
    </>
  );
}
