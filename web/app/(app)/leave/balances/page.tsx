"use client";
import { useState } from "react";
import { Button, Card, ErrorBox, Field, fmtDate, fmtTime, Modal, PageHead, Select, Table, TabTools } from "@/components/ui";
import { api } from "@/lib/api";
import { today, useAction, useApi, useCan } from "@/lib/hooks";
import { useBranches } from "@/lib/lookups";
import { daysText } from "@/components/LeaveForm";
import { DateInput } from "@/components/DateTime";

type B = { opening: number; credited: number; taken: number; adjusted: number; closed: number; balance: number; pending: number };
type Row = { id: string; employee_code: string; full_name: string; branch: { short_code: string } | null; balances: Record<string, B> };
type T = { id: string; code: string; name: string; paid: boolean; state: string };
type Res = { leave_year: { start: string; end: string }; types: T[]; items: Row[] };
type Entry = { id: number; leave_type: { code: string; name: string }; kind: string; days: number; period: string | null; note: string | null; encash_rate: number | null; created_at: string };

const KIND: Record<string, string> = {
  opening: "Opening balance", grant: "Yearly grant", accrual: "Credit", joiner: "Joiner credit", debit: "Leave taken", reversal: "Leave cancelled",
  adjustment: "Adjusted by HR", carry_in: "Carried in", carry_out: "Carried to next year", lapse: "Lapsed", encash: "Encashed",
};
const num = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(1));

// Leave balances of everyone I can see, this leave year; open a row for its entries and to adjust it (HR).
export default function LeaveBalances() {
  const can = useCan();
  const branches = useBranches();
  const [asOf, setAsOf] = useState(today());
  const [branch, setBranch] = useState("");
  const res = useApi<Res>("/leave/balances", { as_of: asOf, branch_id: branch || undefined });
  const [open, setOpen] = useState<Row | null>(null);
  const shown = (res.data?.types ?? []).filter((t) => t.state === "active" || res.data?.items.some((i) => i.balances[t.id]));
  const y = res.data?.leave_year;

  return (
    <>
      <PageHead title="Leave balances" />
      <TabTools>
        <Field label="Branch">
          <Select value={branch} onChange={setBranch} options={[{ value: "", label: "All branches" }, ...branches.options]} />
        </Field>
        <Field label="Leave year holding"><DateInput value={asOf} onChange={(e) => setAsOf(e.target.value || today())} /></Field>
      </TabTools>
      <ErrorBox error={res.error} />
      {y && (
        <p className="muted small" style={{ margin: "0 0 12px" }}>
          Leave year <b>{fmtDate(y.start)} – {fmtDate(y.end)}</b>. Days left to take; open a person to see every entry{can("leave.manage") ? " or change their balance" : ""}.
        </p>
      )}
      {res.data && shown.length === 0 && <div className="note">No leave types yet. HR sets them up in Settings → Leave types.</div>}
      <Card pad={false}>
        <Table
          rows={res.data?.items}
          name="leave-balances"
          exports
          onRow={setOpen}
          empty="No employees."
          cols={[
            { h: "Employee", c: (r) => <>{r.full_name}<div className="muted small">{r.employee_code}</div></> },
            { h: "Branch", c: (r) => r.branch?.short_code ?? "—" },
            ...shown.map((t) => ({
              h: t.code,
              right: true,
              c: (r: Row) => {
                const b = r.balances[t.id];
                if (!b) return <span className="muted">0</span>;
                return t.paid ? (
                  <span title={`Credited ${num(b.credited)} · taken ${num(b.taken)} · pending ${num(b.pending)}`}>
                    {num(b.balance)}
                    {b.pending > 0 && <div className="muted small">{num(b.pending)} pending</div>}
                  </span>
                ) : (
                  <span title="Unpaid days taken">{num(b.taken)} taken</span>
                );
              },
            })),
            { h: "", right: true, c: (r: Row) => <Button kind="link" onClick={() => setOpen(r)}>{can("leave.manage") ? "View / change" : "View"}</Button> },
          ]}
        />
      </Card>
      {open && res.data && <Ledger row={open} types={res.data.types} asOf={asOf} manage={can("leave.manage")} onClose={() => setOpen(null)} onChanged={res.reload} />}
    </>
  );
}

function Ledger({ row, types, asOf, manage, onClose, onChanged }: { row: Row; types: T[]; asOf: string; manage: boolean; onClose: () => void; onChanged: () => void }) {
  const entries = useApi<{ items: Entry[] }>("/leave/ledger", { employee_id: row.id, as_of: asOf });
  const act = useAction();
  const paid = types.filter((t) => t.paid && t.state === "active");
  const [f, setF] = useState({ leave_type_id: paid[0]?.id ?? "", days: "", kind: "adjustment", note: "" });
  const adjust = () =>
    act.run(() => api("/leave/adjustments", { body: { employee_id: row.id, leave_type_id: f.leave_type_id, days: Number(f.days), kind: f.kind, note: f.note, as_of: asOf } })).then((r) => {
      if (!r) return;
      setF({ ...f, days: "", note: "" });
      entries.reload();
      onChanged();
    });
  return (
    <Modal open wide title={`${row.full_name} · leave`} onClose={onClose}>
      <div className="row" style={{ gap: 16, flexWrap: "wrap", marginBottom: 12 }}>
        {types.filter((t) => row.balances[t.id] || t.state === "active").map((t) => {
          const b = row.balances[t.id];
          return (
            <div key={t.id} className="card" style={{ padding: "10px 14px", minWidth: 140 }}>
              <div className="muted small">{t.code} · {t.name}</div>
              <b style={{ fontSize: 20 }}>{t.paid ? num(b?.balance ?? 0) : `${num(b?.taken ?? 0)} taken`}</b>
              {t.paid && b && <div className="muted small">+{num(b.opening + b.credited + b.adjusted)} · −{num(b.taken)}{b.pending ? ` · ${num(b.pending)} pending` : ""}</div>}
            </div>
          );
        })}
      </div>
      {manage && paid.length > 0 && (
        <>
          <h3 className="set-head">Adjust the balance</h3>
          <div className="grid2">
            <Field label="Leave type" name="leave_type_id" error={act.error}><Select value={f.leave_type_id} onChange={(v) => setF({ ...f, leave_type_id: v })} options={paid.map((t) => ({ value: t.id, label: `${t.code} · ${t.name}` }))} /></Field>
            <Field label="Kind" name="kind" error={act.error}><Select value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={[{ value: "adjustment", label: "Adjustment" }, { value: "opening", label: "Opening balance (from before)" }]} /></Field>
            <Field label="Days" name="days" error={act.error} hint="Below zero takes days off"><input type="number" step={0.5} value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} /></Field>
            <Field label="Reason" name="note" error={act.error}><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
          </div>
          <div className="row" style={{ justifyContent: "flex-end", marginBottom: 12 }}><Button kind="main" disabled={act.busy || !f.days} onClick={adjust}>Save adjustment</Button></div>
          <ErrorBox error={act.error} fields={["leave_type_id", "kind", "days", "note"]} />
        </>
      )}
      <h3 className="set-head">Entries this leave year</h3>
      <ErrorBox error={entries.error} />
      <Table
        rows={entries.data?.items}
        search={false}
        empty="No entries yet."
        cols={[
          { h: "When", c: (e) => fmtTime(e.created_at) },
          { h: "Leave", c: (e) => e.leave_type.code },
          { h: "Entry", c: (e) => <>{KIND[e.kind] ?? e.kind}{e.period && ["grant", "accrual", "joiner"].includes(e.kind) && <div className="muted small">for {fmtDate(e.period)}</div>}</> },
          { h: "Days", right: true, c: (e) => (e.days > 0 ? `+${num(e.days)}` : num(e.days)) },
          { h: "Note", c: (e) => e.note ?? (e.encash_rate ? `at ${e.encash_rate}× a day's pay` : "") },
        ]}
      />
      <p className="muted small">{daysText(1)} = one working day. Leave taken shows when it is approved.</p>
    </Modal>
  );
}
