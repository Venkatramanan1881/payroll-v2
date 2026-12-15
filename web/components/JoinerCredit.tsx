"use client";
import { useState } from "react";
import { Button, ErrorBox, Field, fmtDate, Modal, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";

const RULES = [
  { value: "prorated", label: "Pro-rated for the days employed" },
  { value: "full", label: "Full credit" },
  { value: "none", label: "No credit" },
];
type CreditedType = { code: string; name: string; credit_method: string };

/** True when someone joining on this date starts part-way through a month or the leave year (LM-04). */
export const joinsMidPeriod = (joining: string, leaveYearStartMonth = 1) => joining.slice(8, 10) !== "01" || Number(joining.slice(5, 7)) !== leaveYearStartMonth;

/** Add employee pop-up: leave credit for the joining month and the joining year (LM-04). */
export function JoinerCredit({ employeeId, name, joining, types, onDone }: { employeeId: string; name: string; joining: string; types: CreditedType[]; onDone: () => void }) {
  const act = useAction();
  const [f, setF] = useState({ month_rule: "prorated", year_rule: "prorated" });
  const monthly = types.filter((t) => ["monthly", "quarterly", "days_worked"].includes(t.credit_method));
  const yearly = types.filter((t) => t.credit_method === "yearly_grant");
  const save = () => act.run(() => api(`/leave/employees/${employeeId}/joiner-credit`, { method: "PUT", body: f })).then((r) => r && onDone());
  return (
    <Modal
      open
      center
      title="Leave for a new joiner"
      onClose={onDone}
      footer={<><Button onClick={onDone}>Use the leave type defaults</Button><Button kind="main" disabled={act.busy} onClick={save}>Save</Button></>}
    >
      <p className="muted" style={{ marginTop: 0 }}>
        {name} joins on {fmtDate(joining)}, part-way through the month or leave year. How much leave should they get for that first stretch?
      </p>
      {monthly.length > 0 && (
        <Field label="For the joining month" name="month_rule" error={act.error} hint={monthly.map((t) => t.code).join(", ")}>
          <Select value={f.month_rule} onChange={(v) => setF({ ...f, month_rule: v })} options={RULES} />
        </Field>
      )}
      {yearly.length > 0 && (
        <Field label="For the joining leave year" name="year_rule" error={act.error} hint={yearly.map((t) => t.code).join(", ")}>
          <Select value={f.year_rule} onChange={(v) => setF({ ...f, year_rule: v })} options={RULES} />
        </Field>
      )}
      <ErrorBox error={act.error} fields={["month_rule", "year_rule"]} />
    </Modal>
  );
}
