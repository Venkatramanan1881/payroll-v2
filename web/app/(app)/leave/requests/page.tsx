"use client";
import Link from "next/link";
import { useState } from "react";
import { Button, Card, ErrorBox, fmtTime, PageHead, Pill, ReasonDialog, Table, Tabs, TabTools } from "@/components/ui";
import { api } from "@/lib/api";
import { useAccess, useAction, useApi, useCan } from "@/lib/hooks";
import { BulkLeave, dates, daysText, LeaveForm, LeaveReq, sandwiched, useLeaveTypes } from "@/components/LeaveForm";
import { useBranches } from "@/lib/lookups";

type Tab = "mine" | "open" | "all";

// Leave requests: decide those waiting for me, see the rest in my scope, apply on someone's behalf or for many
// people at once (HR). Leave given in the Daily review shows here too.
export default function LeaveRequests() {
  const can = useCan();
  const access = useAccess();
  const [tab, setTab] = useState<Tab>("mine");
  const query = tab === "mine" ? { awaiting_me: true } : tab === "open" ? { state: "pending,escalated" } : {};
  const list = useApi<{ items: LeaveReq[] }>("/leave/requests", query);
  const branches = useBranches();
  const [bulk, setBulk] = useState(false);
  const leaveTypes = useLeaveTypes();
  const types = leaveTypes.types;
  const noTypes = !!leaveTypes.data && types.length === 0;
  const act = useAction();
  const [rejecting, setRejecting] = useState<LeaveReq | null>(null);
  const [cancelling, setCancelling] = useState<LeaveReq | null>(null);
  const [applying, setApplying] = useState(false);

  const decide = (r: LeaveReq, to: "approve" | "reject", reason?: string) =>
    act.run(() => api(`/leave/requests/${r.id}/${to}`, { body: { reason: reason || null }, version: r.version })).then((x) => x && (setRejecting(null), list.reload()));
  const cancel = (reason: string) => act.run(() => api(`/leave/requests/${cancelling!.id}/cancel`, { body: { reason }, version: cancelling!.version })).then((x) => x && (setCancelling(null), list.reload()));
  // The server decides whose turn it is; the buttons show on open requests someone else raised.
  const mayDecide = (r: LeaveReq) => (r.state === "pending" || r.state === "escalated") && r.raised_by !== access.user.id && can("leave.approve");

  return (
    <>
      <PageHead title="Leave requests" />
      {can("leave.manage") && (
        <TabTools to="head-actions" className="row">
          <Button icon="group_add" disabled={!types.length} onClick={() => setBulk(true)}>Apply for many people</Button>
          <Button kind="main" icon="add" disabled={!types.length} onClick={() => setApplying(true)}>Apply leave</Button>
        </TabTools>
      )}
      {can("leave.manage") && noTypes && (
        <div className="note">
          Leave can be applied once leave types are set up. <Link href="/leave/types">Add leave types</Link> (such as Casual leave or Sick leave), then post their credits from Leave balances.
        </div>
      )}
      <TabTools>
        <Tabs value={tab} onChange={setTab} tabs={[{ value: "mine", label: "Waiting for me" }, { value: "open", label: "All open" }, { value: "all", label: "All" }]} />
      </TabTools>
      <ErrorBox error={list.error ?? (rejecting || cancelling ? null : act.error)} />
      <Card pad={false}>
        <Table
          rows={list.data?.items}
          empty={tab === "mine" ? "Nothing waiting for you." : "No leave requests."}
          cols={[
            { h: "Employee", c: (r) => <>{r.employee.full_name}<div className="muted small">{r.employee.employee_code}</div></> },
            { h: "Leave", c: (r) => <>{r.leave_type.code} · {r.leave_type.name}{!r.leave_type.paid && <div className="muted small">unpaid</div>}</> },
            { h: "Dates", c: (r) => dates(r) },
            { h: "Days", right: true, c: (r) => <>{daysText(r.days)}{sandwiched(r) > 0 && <div className="muted small">{sandwiched(r)} sandwiched</div>}</> },
            { h: "Reason", c: (r) => <span title={r.reason}>{r.reason.length > 40 ? r.reason.slice(0, 40) + "…" : r.reason}</span> },
            { h: "Raised", c: (r) => <>{fmtTime(r.created_at)}{r.source === "daily_review" ? <div className="muted small">from daily review</div> : r.on_behalf && <div className="muted small">by HR</div>}</> },
            {
              h: "State",
              c: (r) => (
                <>
                  <Pill value={r.state} />
                  {r.current_approver && <div className="muted small">with {r.current_approver === "hr" ? "HR" : "the manager"}{r.levels > 1 ? ` · step ${r.level} of ${r.levels}` : ""}</div>}
                  {r.cancel_reason && <div className="muted small">{r.cancel_reason}</div>}
                </>
              ),
            },
            {
              h: "",
              right: true,
              c: (r) => (
                <span className="row" style={{ justifyContent: "flex-end" }}>
                  {mayDecide(r) && (
                    <>
                      <Button kind="link" disabled={act.busy} onClick={() => decide(r, "approve")}>Approve</Button>
                      <Button kind="link" onClick={() => { act.setError(null); setRejecting(r); }}>Reject</Button>
                    </>
                  )}
                  {r.state === "approved" && can("leave.manage") && <Button kind="link" onClick={() => { act.setError(null); setCancelling(r); }}>Cancel</Button>}
                </span>
              ),
            },
          ]}
        />
      </Card>
      <ReasonDialog open={!!rejecting} title={`Reject ${rejecting?.employee.full_name ?? ""}'s leave?`} confirm="Reject" busy={act.busy} error={act.error} onClose={() => setRejecting(null)} onConfirm={(x) => decide(rejecting!, "reject", x)} />
      <ReasonDialog open={!!cancelling} title={`Cancel ${cancelling?.employee.full_name ?? ""}'s approved leave?`} confirm="Cancel leave" busy={act.busy} error={act.error} onClose={() => setCancelling(null)} onConfirm={cancel}>
        <p className="muted" style={{ marginTop: 0 }}>The days go back to the balance and attendance for them is worked out again.</p>
      </ReasonDialog>
      {bulk && <BulkLeave types={types} branches={branches.options} onClose={() => setBulk(false)} onDone={list.reload} />}
      {applying && <LeaveForm types={types} onBehalf onClose={() => setApplying(false)} onDone={list.reload} />}
    </>
  );
}
