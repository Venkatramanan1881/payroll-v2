"use client";
import Link from "next/link";
import { Card, Code, ErrorBox, Icon, PageHead, Skeleton } from "@/components/ui";
import { today, useApi, useCan } from "@/lib/hooks";
import { addDays, hhmm } from "../_shared";

type Entry = { shift_id?: string | null; code?: string | null; is_weekly_off?: boolean; source?: string; holiday?: { name: string } };
type View = { rows: { employee: { id: string }; entries: Record<string, Entry> }[]; next_cursor: string | null };
type Shift = { id: string; code: string; name: string; current: { start_time: string; end_time: string; is_night: boolean } | null };

const DAYS = 7;

export default function ShiftDashboard() {
  const can = useCan();
  const approver = can("attendance.shift_swap.approve");
  const from = today();
  const to = addDays(from, DAYS - 1);
  const days = Array.from({ length: DAYS }, (_, i) => addDays(from, i));
  const shifts = useApi<{ items: Shift[] }>("/attendance/shifts", { state: "active" });
  // shortcut: counts the first 100 employees in scope (one roster page); add a server-side count when orgs outgrow that.
  const roster = useApi<View>("/attendance/roster", { from, to });
  const pending = useApi<{ items: unknown[] }>(approver ? "/attendance/shift-requests" : null, { state: "pending" });

  const rows = roster.data?.rows ?? [];
  const on = (d: string) => rows.map((r) => r.entries[d]).filter(Boolean) as Entry[];
  const working = (e: Entry) => !e.is_weekly_off && !e.holiday && !!e.shift_id;
  const t = on(from);
  const kpis = [
    { l: "Active shifts", v: shifts.data?.items.length, i: "schedule" },
    { l: "Working today", v: roster.data && t.filter(working).length, i: "badge" },
    { l: "Not rostered today", v: roster.data && t.filter((e) => working(e) && e.source === "default").length, i: "event_busy", tone: "warn" },
    approver
      ? { l: "Pending shift requests", v: pending.data?.items.length, i: "swap_horiz", href: "/attendance/shift-requests" }
      : { l: "Weekly off today", v: roster.data && t.filter((e) => e.is_weekly_off).length, i: "weekend" },
  ];
  // Shift ids seen in the week, active ones first in code order.
  const list = shifts.data?.items ?? [];
  const count = (d: string, id: string) => on(d).filter((e) => working(e) && e.shift_id === id).length;
  const used = list.filter((s) => days.some((d) => count(d, s.id)));
  const offs = (d: string) => on(d).filter((e) => e.is_weekly_off).length;
  const max = Math.max(1, ...list.map((s) => count(from, s.id)));

  return (
    <>
      <PageHead title="Shift dashboard" />
      <ErrorBox error={shifts.error || roster.error || pending.error} />
      <div className="stack">
        <div className="grid3 kpis4">
          {kpis.map((k) => {
            const body = (
              <div className="card kpi">
                <div className="kpi-top">
                  <span>{k.l}</span>
                  <span className="tile"><Icon name={k.i} fill /></span>
                </div>
                <div className="v" style={k.tone === "warn" && k.v ? { color: "var(--warn)" } : undefined}>{k.v ?? <Skeleton w={64} h={26} />}</div>
              </div>
            );
            return k.href ? <Link key={k.l} href={k.href}>{body}</Link> : <div key={k.l}>{body}</div>;
          })}
        </div>
        <div className="halves">
          <Card title="Today by shift">
            {!roster.data || !shifts.data ? (
              <Skeleton h={80} />
            ) : list.some((s) => count(from, s.id)) ? (
              <div className="bars">
                {list.filter((s) => count(from, s.id)).map((s) => (
                  <div key={s.id}>
                    <div className="spread small">
                      <span className="muted"><Code>{s.code}</Code> {s.name} {s.current && `· ${hhmm(s.current.start_time)}–${hhmm(s.current.end_time)}${s.current.is_night ? " (+1d)" : ""}`}</span>
                      <b>{count(from, s.id)}</b>
                    </div>
                    <div className="bar"><span style={{ width: `${Math.max(4, (count(from, s.id) / max) * 100)}%` }} /></div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted small">Nobody is on a shift today.</p>
            )}
          </Card>
          <Card title="Active shifts">
            {!shifts.data ? (
              <Skeleton h={80} />
            ) : (
              <div className="bars">
                {list.map((s) => (
                  <div key={s.id} className="spread small">
                    <span><Code>{s.code}</Code> {s.name}</span>
                    <span className="muted">{s.current ? `${hhmm(s.current.start_time)}–${hhmm(s.current.end_time)}${s.current.is_night ? " (+1d)" : ""}` : "—"}</span>
                  </div>
                ))}
                <Link className="small" href="/attendance/shifts">Manage shifts <Icon name="arrow_forward" /></Link>
              </div>
            )}
          </Card>
        </div>
        <Card title="Next 7 days" pad={false}>
          {!roster.data || !shifts.data ? (
            <div style={{ padding: 20 }}><Skeleton h={80} /></div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Shift</th>
                    {days.map((d) => (
                      <th key={d} style={{ textAlign: "center" }}>
                        {new Date(d + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short" })} {d.slice(8)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {used.map((s) => (
                    <tr key={s.id}>
                      <td><Code>{s.code}</Code> {s.name}</td>
                      {days.map((d) => <td key={d} style={{ textAlign: "center" }}>{count(d, s.id) || "·"}</td>)}
                    </tr>
                  ))}
                  <tr>
                    <td className="muted">Weekly off</td>
                    {days.map((d) => <td key={d} className="muted" style={{ textAlign: "center" }}>{offs(d) || "·"}</td>)}
                  </tr>
                </tbody>
              </table>
              {roster.data.next_cursor && <p className="muted small" style={{ padding: "8px 16px" }}>Counts cover the first 100 employees.</p>}
            </div>
          )}
          <div style={{ padding: "10px 16px" }}>
            <Link className="small" href="/attendance/roster">Open roster <Icon name="arrow_forward" /></Link>
          </div>
        </Card>
      </div>
    </>
  );
}
