"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Card, Code, CountCards, ErrorBox, Field, Icon, PageHead, Select, Skeleton, useRowFilters } from "@/components/ui";
import { today, useApi, useCan } from "@/lib/hooks";
import { addDays, hhmm } from "../_shared";

type Entry = { shift_id?: string | null; code?: string | null; is_weekly_off?: boolean; source?: string; holiday?: { name: string } };
type View = { rows: { employee: { id: string }; entries: Record<string, Entry> }[]; next_cursor: string | null };
type Shift = { id: string; code: string; name: string; current: { start_time: string; end_time: string; is_night: boolean } | null };

const DAYS = 7;
type Sort = "time" | "name" | "custom";
// The sort and the custom order are kept in this browser, per user.
const SORT_KEY = "payroll.shiftSort";
const ORDER_KEY = "payroll.shiftOrder";

/** Shifts by start time (night shifts after the day ones that start earlier), by name, or in the user's own order. */
function sorted(list: Shift[], sort: Sort, order: string[]) {
  const xs = [...list];
  if (sort === "name") return xs.sort((a, b) => a.name.localeCompare(b.name));
  const byTime = xs.sort((a, b) => (a.current?.start_time ?? "99").localeCompare(b.current?.start_time ?? "99") || (a.current?.end_time ?? "").localeCompare(b.current?.end_time ?? "") || a.code.localeCompare(b.code));
  if (sort !== "custom") return byTime;
  // Shifts not yet placed (new ones) keep their time order, after the placed ones.
  const at = (id: string) => { const i = order.indexOf(id); return i < 0 ? Infinity : i; };
  return byTime.sort((a, b) => at(a.id) - at(b.id));
}

export default function ShiftDashboard() {
  const can = useCan();
  const approver = can("attendance.shift_swap.approve");
  const from = today();
  const to = addDays(from, DAYS - 1);
  const days = Array.from({ length: DAYS }, (_, i) => addDays(from, i));
  const shifts = useApi<{ items: Shift[] }>("/attendance/shifts", { state: "active" });
  // shortcut: counts the first 100 employees in scope (one roster page); add a server-side count when orgs outgrow that.
  const roster = useApi<View>("/attendance/roster", { from, to });
  const [sort, setSort] = useState<Sort>("time");
  const [order, setOrder] = useState<string[]>([]);
  useEffect(() => {
    const s = localStorage.getItem(SORT_KEY);
    if (s === "time" || s === "name" || s === "custom") setSort(s);
    try { setOrder(JSON.parse(localStorage.getItem(ORDER_KEY) ?? "[]")); } catch { /* none kept */ }
  }, []);
  const pickSort = (v: string) => { const x = (v || "time") as Sort; setSort(x); localStorage.setItem(SORT_KEY, x); };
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
  const list = sorted(shifts.data?.items ?? [], sort, order);
  // Custom order: move a shift up or down; the order starts from what is shown.
  const move = (id: string, by: number) => {
    const ids = list.map((s) => s.id);
    const i = ids.indexOf(id), j = i + by;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    setOrder(ids);
    localStorage.setItem(ORDER_KEY, JSON.stringify(ids));
  };
  const count = (d: string, id: string) => on(d).filter((e) => working(e) && e.shift_id === id).length;
  const used = list.filter((s) => days.some((d) => count(d, s.id)));
  const offs = (d: string) => on(d).filter((e) => e.is_weekly_off).length;
  // Column filters on both lists.
  const name = (s: (typeof list)[number]) => `${s.code} ${s.name}`;
  const act = useRowFilters(list, [
    { label: "Shift", get: name },
    { label: "Start", get: (s) => (s.current ? hhmm(s.current.start_time) : null) },
    { label: "End", get: (s) => (s.current ? hhmm(s.current.end_time) : null) },
    { label: "Night shift", get: (s) => (s.current?.is_night ? "Night" : "Day") },
  ]);
  const week = useRowFilters(used, [{ label: "Shift", get: name }]);

  return (
    <>
      <PageHead title="Shift dashboard">
        <Field label="Sort shifts">
          <Select value={sort} onChange={pickSort} options={[{ value: "time", label: "By time" }, { value: "name", label: "By shift name" }, { value: "custom", label: "Custom order" }]} />
        </Field>
      </PageHead>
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
        {!roster.data || !shifts.data ? (
          <Skeleton h={110} r={8} />
        ) : (
          <CountCards title="Today by shift" empty="Nobody is on a shift today."
            items={list.filter((s) => count(from, s.id)).map((s) => ({
              key: s.id,
              label: <><Code>{s.code}</Code> {s.name}{s.current && ` · ${hhmm(s.current.start_time)}–${hhmm(s.current.end_time)}${s.current.is_night ? " (+1d)" : ""}`}</>,
              value: count(from, s.id),
            }))} />
        )}
          <Card title="Active shifts" actions={sort === "custom" && <span className="muted small">Use the arrows to set your order</span>}>
            {!shifts.data ? (
              <Skeleton h={80} />
            ) : (
              <div className="bars">
                {act.bar}
                {act.filtered.map((s) => { const i = list.indexOf(s); return (
                  <div key={s.id} className="spread small">
                    <span><Code>{s.code}</Code> {s.name}</span>
                    <span className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
                      <span className="muted">{s.current ? `${hhmm(s.current.start_time)}–${hhmm(s.current.end_time)}${s.current.is_night ? " (+1d)" : ""}` : "—"}</span>
                      {sort === "custom" && (
                        <>
                          <button type="button" className="icon-btn" aria-label={`Move ${s.code} up`} disabled={i === 0} onClick={() => move(s.id, -1)}><Icon name="arrow_upward" /></button>
                          <button type="button" className="icon-btn" aria-label={`Move ${s.code} down`} disabled={i === list.length - 1} onClick={() => move(s.id, 1)}><Icon name="arrow_downward" /></button>
                        </>
                      )}
                    </span>
                  </div>
                ); })}
                <Link className="small" href="/attendance/shifts">Manage shifts <Icon name="arrow_forward" /></Link>
              </div>
            )}
          </Card>
        <Card title="Next 7 days" pad={false}>
          {!roster.data || !shifts.data ? (
            <div style={{ padding: 20 }}><Skeleton h={80} /></div>
          ) : (
            <div className="table-wrap">
              <div style={{ padding: "10px 16px" }}>{week.bar}</div>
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
                  {week.filtered.map((s) => (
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
