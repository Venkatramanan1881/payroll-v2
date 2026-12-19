"use client";
import { useState } from "react";
import { Button, Card, ErrorBox, fmtDate, fmtTime, Loading, PageHead, Pill, ReasonDialog, Table } from "@/components/ui";
import { api } from "@/lib/api";
import { today, useAction, useApi, useCan } from "@/lib/hooks";
import { dates, daysText, LeaveForm, LeaveReq, LeaveType } from "@/components/LeaveForm";

type Bal = { opening: number; credited: number; taken: number; adjusted: number; balance: number; pending: number };
type Mine = { leave_year: { start: string; end: string }; items: { leave_type: LeaveType & { credit_method: string; credit_days: number }; balance: Bal; available: number | null }[] };

const num = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(1));

// My leave: balances, apply, my requests (withdraw while open, cancel approved leave before it starts).
export default function MyLeave() {
  const can = useCan();
  const mine = useApi<Mine>("/leave/me/balances");
  const reqs = useApi<{ items: LeaveReq[] }>("/leave/requests", { mine: true });
  const act = useAction();
  const [applying, setApplying] = useState(false);
  const [back, setBack] = useState<LeaveReq | null>(null);
  const reload = () => (mine.reload(), reqs.reload());
  const types = (mine.data?.items ?? []).map((i) => i.leave_type);

  const takeBack = (reason: string) => {
    const r = back!;
    const call =
      r.state === "approved"
        ? api(`/leave/requests/${r.id}/cancel`, { body: { reason }, version: r.version })
        : api(`/leave/requests/${r.id}/withdraw`, { method: "POST", version: r.version });
    act.run(() => call).then((x) => x && (setBack(null), reload()));
  };

  return (
    <>
      <PageHead title="My leave" sub={mine.data ? `Leave year ${fmtDate(mine.data.leave_year.start)} – ${fmtDate(mine.data.leave_year.end)}` : undefined}>
        {can("leave.request") && types.length > 0 && <Button kind="main" icon="add" onClick={() => setApplying(true)}>Apply for leave</Button>}
      </PageHead>
      <ErrorBox error={mine.error} />
      {!mine.data && !mine.error && <Loading />}
      {mine.data && mine.data.items.length === 0 && <div className="note">Your organisation hasn&apos;t set up leave types yet.</div>}
      <div className="lv-cards">
        {mine.data?.items.map((i) => (
          <div key={i.leave_type.id} className="card lv-card">
            <span className="muted small">{i.leave_type.code} · {i.leave_type.name}</span>
            {i.leave_type.paid ? (
              <>
                <b>{num(i.available ?? 0)}</b>
                <span className="muted small">
                  available{i.balance.pending > 0 ? ` · ${num(i.balance.pending)} waiting` : ""} · {num(i.balance.taken)} taken
                </span>
              </>
            ) : (
              <>
                <b>{num(i.balance.taken)}</b>
                <span className="muted small">days taken (unpaid)</span>
              </>
            )}
          </div>
        ))}
      </div>

      <h2 className="set-head">My requests</h2>
      <ErrorBox error={reqs.error} />
      <Card pad={false}>
        <Table
          rows={reqs.data?.items}
          search={false}
          empty="You haven't asked for leave yet."
          cols={[
            { h: "Leave", c: (r) => `${r.leave_type.code} · ${r.leave_type.name}` },
            { h: "Dates", c: (r) => dates(r) },
            { h: "Days", right: true, c: (r) => daysText(r.days) },
            { h: "Asked", c: (r) => fmtTime(r.created_at) },
            {
              h: "State",
              c: (r) => (
                <>
                  <Pill value={r.state} />
                  {r.current_approver && <div className="muted small">with {r.current_approver === "hr" ? "HR" : "your manager"}</div>}
                  {r.decisions.filter((d) => d.action === "reject" && d.reason).map((d, k) => <div key={k} className="muted small">{d.reason}</div>)}
                </>
              ),
            },
            {
              h: "",
              right: true,
              c: (r) =>
                r.state === "pending" || r.state === "escalated" ? (
                  <Button kind="link" onClick={() => { act.setError(null); setBack(r); }}>Withdraw</Button>
                ) : (
                  r.state === "approved" && r.from_date > today() && <Button kind="link" onClick={() => { act.setError(null); setBack(r); }}>Cancel</Button>
                ),
            },
          ]}
        />
      </Card>


      {applying && <LeaveForm types={types} onClose={() => setApplying(false)} onDone={reload} />}
      <ReasonDialog
        open={!!back}
        title={back?.state === "approved" ? "Cancel this leave?" : "Withdraw this request?"}
        required={back?.state === "approved"}
        confirm={back?.state === "approved" ? "Cancel leave" : "Withdraw"}
        onClose={() => setBack(null)}
        onConfirm={takeBack}
        error={act.error}
        busy={act.busy}
      >
        <p className="muted" style={{ marginTop: 0 }}>{back && `${back.leave_type.name}, ${dates(back)}`}</p>
      </ReasonDialog>
    </>
  );
}
