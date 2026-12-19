"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Button, Card, ErrorBox, fmtDate, fmtTime, PageHead, Pill, ReasonDialog, Select, Table, TabTools, useDraft } from "@/components/ui";
import { api } from "@/lib/api";
import { useAccess, useAction, useApi, useCan } from "@/lib/hooks";

type Req = any;
type Act = "approve" | "reject" | "withdraw" | "cancel";
const STATES = ["pending", "scheduled", "effective", "rejected", "withdrawn", "cancelled"].map((s) => ({ value: s, label: s }));

// S2–S7.
export default function StatusRequests() {
  const me = useAccess();
  const can = useCan();
  const [state, setState] = useState("pending");
  const [mine, setMine] = useState(false);
  // Filters apply on Submit.
  const dr = useDraft({ state, mine }, (v) => { setState(v.state); setMine(v.mine); });
  const list = useApi<{ items: Req[]; next_cursor: string | null }>("/status-requests", { state, awaiting_me: mine || undefined, limit: 200 });
  // Pages after the first, from "Load more"; dropped whenever the first page reloads.
  const [more, setMore] = useState<{ items: Req[]; cursor: string | null }>({ items: [], cursor: null });
  useEffect(() => setMore({ items: [], cursor: list.data?.next_cursor ?? null }), [list.data]);
  const rows = list.data ? [...list.data.items, ...more.items] : undefined;
  const loadMore = async () => {
    const q = new URLSearchParams({ state, limit: "200", cursor: more.cursor! });
    if (mine) q.set("awaiting_me", "true");
    const page = await api<{ items: Req[]; next_cursor: string | null }>(`/status-requests?${q}`);
    setMore((m) => ({ items: [...m.items, ...page.items], cursor: page.next_cursor }));
  };
  const act = useAction();
  const canDecide = (r: Req) => r.state === "pending" && can("employee.status.approve") && r.raised_by?.id !== me.user.id;

  // Bulk approve: the same approve call per request, a few at a time; each one still runs every server check.
  const [sel, setSel] = useState<Set<string>>(new Set());
  const shown = useRef<Req[]>([]);
  const shownOk = () => shown.current.filter(canDecide);
  const allShown = shownOk().length > 0 && shownOk().every((r) => sel.has(r.id));
  const toggleAll = () => setSel(allShown ? new Set() : new Set(shownOk().map((r) => r.id)));
  const toggle = (id: string) => setSel((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulk, setBulk] = useState<{ done: number; total: number; failed: { r: Req; why: string }[]; running: boolean } | null>(null);
  const approveSelected = async (note: string) => {
    const todo = (rows ?? []).filter((r) => sel.has(r.id) && canDecide(r));
    setBulkOpen(false);
    setBulk({ done: 0, total: todo.length, failed: [], running: true });
    const queue = [...todo];
    const worker = async () => {
      for (let r = queue.shift(); r; r = queue.shift()) {
        const req = r;
        try {
          await api(`/status-requests/${req.id}/approve`, { method: "POST", body: { note: note || undefined }, version: req.version });
          setBulk((b) => b && { ...b, done: b.done + 1 });
        } catch (e: any) {
          setBulk((b) => b && { ...b, done: b.done + 1, failed: [...b.failed, { r: req, why: e?.detail ?? e?.title ?? e?.message ?? "Failed" }] });
        }
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    setBulk((b) => b && { ...b, running: false });
    setSel(new Set());
    list.reload();
  };
  const [pick, setPick] = useState<{ r: Req; a: Act } | null>(null);
  const run = (reason: string) => {
    const { r, a } = pick!;
    const body = a === "approve" ? { note: reason || undefined } : a === "withdraw" ? undefined : { reason };
    act.run(() => api(`/status-requests/${r.id}/${a}`, { method: "POST", body, version: r.version })).then((x) => x && (setPick(null), list.reload()));
  };
  const actions = (r: Req) => (
    <div className="row" style={{ justifyContent: "flex-end" }}>
      {canDecide(r) && (
        <>
          <Button kind="link" onClick={() => setPick({ r, a: "approve" })}>Approve</Button>
          <Button kind="link" onClick={() => setPick({ r, a: "reject" })}>Reject</Button>
        </>
      )}
      {r.state === "pending" && r.raised_by?.id === me.user.id && <Button kind="link" onClick={() => setPick({ r, a: "withdraw" })}>Withdraw</Button>}
      {r.state === "scheduled" && can("employee.status.cancel") && <Button kind="link" onClick={() => setPick({ r, a: "cancel" })}>Cancel</Button>}
    </div>
  );
  return (
    <>
      <PageHead title="Status requests" />
      <TabTools>
        <Select value={dr.draft.state} onChange={(v) => dr.setDraft({ ...dr.draft, state: v })} options={STATES} placeholder="Any state" />
        <label className="check">
          <input type="checkbox" checked={dr.draft.mine} onChange={(x) => dr.setDraft({ ...dr.draft, mine: x.target.checked })} /> Awaiting me
        </label>
        {dr.submit}
      </TabTools>
      <ErrorBox error={list.error} />
      <Card pad={false}>
        {(sel.size > 0 || bulk) && (
          <div className="row" style={{ padding: "10px 16px", gap: 10, borderBottom: "1px solid var(--border)", flexWrap: "wrap" }}>
            {bulk?.running ? (
              <b className="small">Approving {bulk.done} of {bulk.total}…</b>
            ) : (
              <>
                {sel.size > 0 && <b className="small">{sel.size} selected</b>}
                {sel.size > 0 && <Button kind="main" onClick={() => setBulkOpen(true)}>Approve selected</Button>}
                {sel.size > 0 && <Button kind="link" onClick={() => setSel(new Set())}>Clear selection</Button>}
                {bulk && (
                  <span className="small">
                    Approved {bulk.total - bulk.failed.length} of {bulk.total}.
                    {bulk.failed.length > 0 && ` ${bulk.failed.length} could not be approved:`}
                  </span>
                )}
                {bulk && <Button kind="link" onClick={() => setBulk(null)}>Dismiss</Button>}
              </>
            )}
            {bulk && !bulk.running && bulk.failed.length > 0 && (
              <ul className="small" style={{ width: "100%", margin: 0, maxHeight: 160, overflow: "auto" }}>
                {bulk.failed.map(({ r, why }) => <li key={r.id}>{r.employee.employee_code} · {r.employee.full_name}: {why}</li>)}
              </ul>
            )}
          </div>
        )}
        <Table
          rows={rows}
          shownRef={shown}
          empty="No requests."
          cols={[
            ...(can("employee.status.approve") ? [{
              h: <input type="checkbox" aria-label="Select all shown that you can approve" checked={allShown} onChange={toggleAll} />,
              tight: true,
              c: (r: Req) => canDecide(r) ? <input type="checkbox" aria-label={`Select ${r.employee.full_name}`} checked={sel.has(r.id)} onChange={() => toggle(r.id)} /> : null,
            }] : []),
            { h: "Employee", c: (r) => <Link href={`/employees/${r.employee.id}`}>{r.employee.employee_code} · {r.employee.full_name}</Link> },
            { h: "Change", c: (r) => <>{r.from_status} → <b>{r.to_status}</b></> },
            { h: "Effective", c: (r) => fmtDate(r.effective_date) },
            { h: "Reason", c: (r) => r.reason },
            { h: "Approver", c: (r) => r.approver_role?.replace(/_/g, " ") },
            { h: "Raised", c: (r) => `${r.raised_by?.name ?? ""} · ${fmtTime(r.raised_at)}` },
            { h: "State", c: (r) => <Pill value={r.state} /> },
            { h: "", c: actions, right: true },
          ]}
        />
        {more.cursor && (
          <div className="row" style={{ padding: "10px 16px", justifyContent: "center" }}>
            <Button kind="link" onClick={() => act.run(loadMore)}>Load more</Button>
          </div>
        )}
      </Card>
      <ReasonDialog
        open={bulkOpen}
        title={`Approve ${sel.size} request${sel.size === 1 ? "" : "s"}`}
        label="Note"
        confirm="Approve all"
        onClose={() => setBulkOpen(false)}
        onConfirm={approveSelected}
      >
        <p>Each request is approved on its own, with the same checks as approving it by hand. Any that fail are listed afterwards.</p>
      </ReasonDialog>
      <ReasonDialog
        open={!!pick}
        title={pick ? `${pick.a[0].toUpperCase()}${pick.a.slice(1)} request` : ""}
        label={pick?.a === "approve" ? "Note" : "Reason"}
        required={pick?.a === "reject" || pick?.a === "cancel"}
        confirm={pick?.a === "approve" ? "Approve" : "Confirm"}
        onClose={() => setPick(null)}
        onConfirm={run}
        error={act.error}
        busy={act.busy}
      >
        {pick && (
          <p>
            {pick.r.employee.full_name}: {pick.r.from_status} → {pick.r.to_status} from {fmtDate(pick.r.effective_date)}
          </p>
        )}
      </ReasonDialog>
    </>
  );
}
