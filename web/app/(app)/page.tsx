"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Card, Code, ErrorBox, Kpi, PageHead, Pill, Table } from "@/components/ui";
import { today, useAccess, useApi, useCan } from "@/lib/hooks";

type Row = { present: number; absent: number; late: number; missed_punches: number };
type Dash = { date: string; branches: Row[] };
type Issue = Record<string, unknown>;

const tags = (s: unknown) => (s ? <span className="row" style={{ gap: 4, flexWrap: "wrap" }}>{String(s).split(/,\s*/).map((f) => <Pill key={f} value={f} />)}</span> : "—");

/** Today at a glance: four counts (one call), then who is absent or irregular today (one call). */
export default function Overview() {
  const access = useAccess();
  const can = useCan();
  const router = useRouter();
  const day = today();
  // A plain employee (no dashboard view) belongs on "My day"; an employee who also manages still sees the overview.
  const canDash = can("dashboard.attendance");
  const canR1 = can("report.r1");
  const sendToPortal = access.user.kind === "employee" && !canDash && !canR1;
  useEffect(() => { if (sendToPortal) router.replace("/portal"); }, [sendToPortal, router]);
  const dash = useApi<Dash>(canDash ? "/attendance/dashboard/attendance" : null);
  const list = useApi<{ rows: Issue[] }>(canR1 ? "/attendance/reports/absentees" : null, { from: day, to: day });

  const sum = (k: keyof Row) => (dash.data?.branches ?? []).reduce((n, r) => n + (Number(r[k]) || 0), 0);
  const report = "/attendance/reports?report=r1";

  if (sendToPortal) return null;
  if (!canDash && !canR1)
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
            <Table fill={false} tools={false}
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
