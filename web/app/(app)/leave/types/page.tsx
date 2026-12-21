"use client";
import { SETTING_HELP } from "@/lib/setting-help";
import Link from "next/link";
import { useState } from "react";
import { Button, Card, Code, ErrorBox, Field, Modal, MultiSelect, PageHead, Pill, ReasonDialog, Select, Table, TabTools } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useApi, useCan } from "@/lib/hooks";
import { useList } from "@/lib/lookups";

type LT = {
  id: string; code: string; name: string; paid: boolean; half_day: boolean; credit_method: string; credit_days: number;
  days_worked_per_credit: number | null; credit_at_start: boolean; joiner_rule: string; max_balance: number | null;
  year_end: string; carry_max: number | null; encash_max: number | null; encash_rate: number; negative_allowed: number;
  min_notice_days: number; max_consecutive_days: number | null; back_date_days: number | null; sandwich: boolean;
  employee_type_ids: string[]; category_ids: string[]; after_probation: boolean; lapse_each_period: boolean; encash_frequency: string; state: string; version: number; used?: boolean;
};

const METHODS: Record<string, string> = {
  yearly_grant: "Granted at the start of the leave year",
  monthly: "Credited every month",
  quarterly: "Credited every quarter",
  days_worked: "Earned by days worked",
  none: "Not credited (HR adds days by hand)",
};
const YEAR_END: Record<string, string> = {
  lapse: "Unused days lapse",
  carry_forward: "Carry forward (up to a limit), the rest lapse",
  encash: "Encash (up to a limit), the rest lapse",
  carry_then_encash: "Carry forward, then encash, the rest lapse",
};
const JOINER: Record<string, string> = { prorated: "Pro-rated for the days employed", full: "Full credit", none: "No credit" };
const opts = (m: Record<string, string>) => Object.entries(m).map(([value, label]) => ({ value, label }));

const BLANK: Partial<LT> = {
  code: "", name: "", paid: true, half_day: true, credit_method: "monthly", credit_days: 1, days_worked_per_credit: 20, credit_at_start: false,
  joiner_rule: "prorated", max_balance: null, year_end: "lapse", carry_max: null, encash_max: null, encash_rate: 1, negative_allowed: 0,
  min_notice_days: 0, max_consecutive_days: null, back_date_days: 3, sandwich: true, employee_type_ids: [], category_ids: [], after_probation: false,
  lapse_each_period: false, encash_frequency: "yearly",
};
const KEYS = Object.keys(BLANK) as (keyof LT)[];
const PAY_OUT: Record<string, string> = { yearly: "Once a year, at the end of the leave year", quarterly: "Every quarter", monthly: "Every month", weekly: "Every week" };

/** Ready-made starting points for a new type: pick one, then change what differs. */
const PRESETS: { label: string; about: string; v: Partial<LT> }[] = [
  { label: "Casual leave", about: "1 day a month, half days allowed, unused days lapse at year end",
    v: { code: "CL", name: "Casual Leave", paid: true, half_day: true, credit_method: "monthly", credit_days: 1, year_end: "lapse", min_notice_days: 1 } },
  { label: "Sick leave", about: "12 days at the start of the year, can be asked for after the day",
    v: { code: "SL", name: "Sick Leave", paid: true, half_day: true, credit_method: "yearly_grant", credit_days: 12, year_end: "lapse", back_date_days: 7, min_notice_days: 0 } },
  { label: "Earned leave", about: "1 day for every 20 days worked, carried forward up to 30 days",
    v: { code: "EL", name: "Earned Leave", paid: true, half_day: false, credit_method: "days_worked", credit_days: 1, days_worked_per_credit: 20, year_end: "carry_forward", carry_max: 30, min_notice_days: 7 } },
  { label: "Paid out every month", about: "1 day a month; what is not used is paid with the month's salary",
    v: { code: "PL", name: "Paid Leave", paid: true, half_day: true, credit_method: "monthly", credit_days: 1, year_end: "encash", encash_frequency: "monthly", encash_rate: 1 } },
  { label: "Loss of pay", about: "Unpaid leave, no balance",
    v: { code: "LOP", name: "Loss of Pay", paid: false, half_day: true, credit_method: "none", credit_days: 0, year_end: "lapse" } },
];

/** What the type does, in one or two plain sentences (shown while editing). */
function explain(f: Partial<LT>) {
  if (!f.paid) return "Unpaid: no balance is kept; each day taken is cut from pay.";
  const n = (x?: number | null) => `${x ?? 0} day${x === 1 ? "" : "s"}`;
  const how = f.credit_method === "yearly_grant" ? `${n(f.credit_days)} at the start of each leave year`
    : f.credit_method === "monthly" ? `${n(f.credit_days)} every month` : f.credit_method === "quarterly" ? `${n(f.credit_days)} every quarter`
      : f.credit_method === "days_worked" ? `${n(f.credit_days)} for every ${f.days_worked_per_credit ?? "?"} days worked` : "no days on their own (HR adds them)";
  const end = f.lapse_each_period ? `unused days lapse at the end of each ${f.credit_method === "quarterly" ? "quarter" : "month"}`
    : f.year_end === "carry_forward" ? `unused days move to next year${f.carry_max != null ? ` (up to ${n(f.carry_max)})` : ""}`
      : f.year_end === "encash" ? `unused days are paid out ${f.encash_frequency && f.encash_frequency !== "yearly" ? `every ${{ weekly: "week", monthly: "month", quarterly: "quarter" }[f.encash_frequency]}` : "at the end of the year"}${f.encash_max != null ? ` (up to ${n(f.encash_max)} each time)` : ""}`
        : f.year_end === "carry_then_encash" ? "unused days move to next year up to a limit, and the rest are paid out"
          : "unused days lapse at the end of the year";
  return `Each person gets ${how}; ${end}.${f.half_day ? " Half days are allowed." : ""}`;
}

/** How a type is credited, in a few words for the table. */
function credit(t: LT) {
  if (!t.paid) return "Unpaid (loss of pay)";
  const d = `${t.credit_days} day${t.credit_days === 1 ? "" : "s"}`;
  switch (t.credit_method) {
    case "yearly_grant": return `${d} a year`;
    case "monthly": return `${d} a month`;
    case "quarterly": return `${d} a quarter`;
    case "days_worked": return `${d} per ${t.days_worked_per_credit} days worked`;
    default: return "Added by HR";
  }
}
function yearEnd(t: LT): string {
  if (!t.paid) return "—";
  if (t.lapse_each_period) return `Lapse each ${t.credit_method === "quarterly" ? "quarter" : "month"}`;
  const cap = (x: number | null) => (x == null ? "all" : `up to ${x}`);
  switch (t.year_end) {
    case "carry_forward": return `Carry ${cap(t.carry_max)}`;
    case "encash": return `Encash ${cap(t.encash_max)} at ${t.encash_rate}× pay${t.encash_frequency && t.encash_frequency !== "yearly" ? `, ${t.encash_frequency}` : ""}`;
    case "carry_then_encash": return `Carry ${cap(t.carry_max)}, encash ${cap(t.encash_max)} at ${t.encash_rate}×`;
    default: return "Lapse";
  }
}

/** Number input for an optional value: empty = no limit (null). */
function Num({ value, onChange, step = 0.5, min = 0, placeholder }: { value: number | null | undefined; onChange: (v: number | null) => void; step?: number; min?: number; placeholder?: string }) {
  return <input type="number" step={step} min={min} value={value ?? ""} placeholder={placeholder} onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))} />;
}
function Check({ label, value, onChange }: { label: string; value: boolean | undefined; onChange: (v: boolean) => void }) {
  return (
    <label className="row" style={{ gap: 8, alignItems: "center" }}>
      <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

// Settings → Leave types (LM-01–12). Approval steps, the sandwich rule and punches on leave days are policy settings.
export default function LeaveTypes() {
  const can = useCan();
  const manage = can("leave.manage");
  const list = useApi<{ items: LT[] }>("/leave/types");
  const types = useList("employee-types");
  const cats = useList("categories");
  const act = useAction();
  const [edit, setEdit] = useState<LT | "new" | null>(null);
  const [f, setF] = useState<Partial<LT>>(BLANK);
  const [toggle, setToggle] = useState<LT | null>(null);
  const [ran, setRan] = useState(false);
  const set = (p: Partial<LT>) => setF({ ...f, ...p });

  const open = (t: LT | "new") => {
    act.setError(null);
    setF(t === "new" ? BLANK : Object.fromEntries(KEYS.map((k) => [k, t[k]])));
    setEdit(t);
  };
  const save = () => {
    const body = Object.fromEntries(KEYS.map((k) => [k, f[k]]));
    act
      .run(() => (edit === "new" ? api("/leave/types", { body }) : api(`/leave/types/${(edit as LT).id}`, { method: "PATCH", body, version: (edit as LT).version })))
      .then((r) => r && (setEdit(null), list.reload()));
  };
  const flip = (reason: string) => {
    const t = toggle!;
    act.run(() => api(`/leave/types/${t.id}/${t.state === "active" ? "deactivate" : "activate"}`, { body: { reason: reason || undefined }, version: t.version })).then((r) => r && (setToggle(null), list.reload()));
  };
  const runCredits = () => act.run(() => api("/leave/credits/run", { body: {} })).then((r) => r && setRan(true));

  return (
    <>
      <PageHead title="Leave types" sub="Who gets which leave, how it builds up, and what happens at the end of the leave year" />
      {manage && (
        <TabTools to="head-actions" className="row">
          <Button icon="autorenew" disabled={act.busy} onClick={runCredits}>Post credits now</Button>
          <Button kind="main" icon="add" onClick={() => open("new")}>New leave type</Button>
        </TabTools>
      )}
      <div className="note">
        Credits are posted every night. Approval steps, the sandwich rule and punches on leave days are set per policy in{" "}
        <Link href="/attendance/policies">Policy sets</Link> (LM-13, LM-16 to LM-20, LV-01). The leave year starts in the month set in{" "}
        <Link href="/org/settings">Employee settings</Link>.
        {ran && <div><b>Posting credits now. Balances update within a minute or two.</b></div>}
      </div>
      <ErrorBox error={list.error ?? (edit || toggle ? null : act.error)} />
      <Card pad={false}>
        <Table
          rows={list.data?.items}
          empty="No leave types yet. Add the leave your organisation gives, such as casual, sick and earned leave, and loss of pay."
          cols={[
            { h: "Code", c: (t) => <Code>{t.code}</Code> },
            { h: "Name", c: (t) => t.name },
            { h: "Credit", c: (t) => credit(t) },
            { h: "Year end", c: (t) => yearEnd(t) },
            { h: "Half days", c: (t) => (t.half_day ? "Yes" : "No") },
            { h: "State", c: (t) => <Pill value={t.state} />, filter: ["active"] },
            {
              h: "",
              right: true,
              c: (t) =>
                manage && (
                  <span className="row" style={{ justifyContent: "flex-end" }}>
                    <Button kind="link" onClick={() => open(t)}>Edit</Button>
                    <Button kind="link" onClick={() => { act.setError(null); setToggle(t); }}>{t.state === "active" ? "Deactivate" : "Activate"}</Button>
                  </span>
                ),
            },
          ]}
        />
      </Card>
      <Modal
        open={!!edit}
        wide
        title={edit === "new" ? "New leave type" : `Edit ${(edit as LT | null)?.name ?? ""}`}
        onClose={() => setEdit(null)}
        footer={<><Button onClick={() => setEdit(null)}>Cancel</Button><Button kind="main" disabled={act.busy} onClick={save}>Save</Button></>}
      >
        {edit === "new" && (
          <>
            <h3 className="set-head">Start from</h3>
            <div className="preset-row">
              {PRESETS.map((p) => (
                <button key={p.label} type="button" className="preset" onClick={() => setF({ ...BLANK, ...p.v })}>
                  <b>{p.label}</b><span className="muted small">{p.about}</span>
                </button>
              ))}
            </div>
          </>
        )}
        <div className="note" role="status">{explain(f)}</div>
        <h3 className="set-head">The leave</h3>
        <div className="grid2">
          <Field label="Code" name="code" info={SETTING_HELP["leave.code"]} error={act.error} hint="Up to 8 letters, such as CL" required><input value={f.code ?? ""} onChange={(e) => set({ code: e.target.value.toUpperCase() })} /></Field>
          <Field label="Name" name="name" info={SETTING_HELP["leave.name"]} error={act.error} required><input value={f.name ?? ""} onChange={(e) => set({ name: e.target.value })} /></Field>
          <Field label="Pay" name="paid" info={SETTING_HELP["leave.paid"]} error={act.error}>
            <Select value={f.paid ? "paid" : "unpaid"} onChange={(v) => set({ paid: v === "paid", credit_method: v === "paid" ? (f.credit_method === "none" ? "monthly" : f.credit_method) : "none" })} options={[{ value: "paid", label: "Paid, from a balance" }, { value: "unpaid", label: "Unpaid (loss of pay)" }]} />
          </Field>
          <Field label="Half days" name="half_day" info={SETTING_HELP["leave.half_day"]} error={act.error}><Check label="Can be taken as a half day" value={f.half_day} onChange={(v) => set({ half_day: v })} /></Field>
        </div>

        {f.paid && (
          <>
            <h3 className="set-head">How it builds up</h3>
            <div className="grid2">
              <Field label="Credit" name="credit_method" info={SETTING_HELP["leave.credit_method"]} error={act.error} wide>
                <Select value={f.credit_method} onChange={(v) => set({ credit_method: v, ...(v === "monthly" || v === "quarterly" ? {} : { lapse_each_period: false }) })} options={opts(METHODS)} />
              </Field>
              {f.credit_method !== "none" && (
                <Field label={f.credit_method === "yearly_grant" ? "Days a year" : f.credit_method === "days_worked" ? "Days credited each time" : `Days each ${f.credit_method === "quarterly" ? "quarter" : "month"}`} name="credit_days" info={SETTING_HELP["leave.credit_days"]} error={act.error}>
                  <Num value={f.credit_days} onChange={(v) => set({ credit_days: v ?? 0 })} />
                </Field>
              )}
              {f.credit_method === "days_worked" && (
                <Field label="For every … days worked" name="days_worked_per_credit" info={SETTING_HELP["leave.days_worked_per_credit"]} error={act.error} hint="Present days; a half day counts half">
                  <Num value={f.days_worked_per_credit} step={1} min={1} onChange={(v) => set({ days_worked_per_credit: v })} />
                </Field>
              )}
              {(f.credit_method === "monthly" || f.credit_method === "quarterly") && !f.lapse_each_period && (
                <Field label="Credited on" name="credit_at_start" info={SETTING_HELP["leave.credit_at_start"]} error={act.error}>
                  <Select value={f.credit_at_start ? "start" : "end"} onChange={(v) => set({ credit_at_start: v === "start" })} options={[{ value: "end", label: "The last day of the period" }, { value: "start", label: "The first day of the period" }]} />
                </Field>
              )}
              {f.credit_method !== "none" && (
                <Field label="Joiners in the middle of a period" name="joiner_rule" info={SETTING_HELP["leave.joiner_rule"]} error={act.error} hint="The default; HR can choose per joiner when adding them">
                  <Select value={f.joiner_rule} onChange={(v) => set({ joiner_rule: v })} options={opts(JOINER)} />
                </Field>
              )}
              <Field label="Most days a balance can hold" name="max_balance" info={SETTING_HELP["leave.max_balance"]} error={act.error} hint="Empty = no limit"><Num value={f.max_balance} onChange={(v) => set({ max_balance: v })} placeholder="No limit" /></Field>
              <Field label="Can go below zero by" name="negative_allowed" info={SETTING_HELP["leave.negative_allowed"]} error={act.error} hint="Days; 0 = never below zero"><Num value={f.negative_allowed} onChange={(v) => set({ negative_allowed: v ?? 0 })} /></Field>
            </div>

            <h3 className="set-head">End of the leave year</h3>
            <div className="grid2">
              <Field label="Unused days" name="year_end" info={SETTING_HELP["leave.year_end"]} error={act.error} wide hint={f.lapse_each_period ? `Each ${f.credit_method === "quarterly" ? "quarter" : "month"}'s days are credited on its first day and must be used by its last day.` : undefined}>
                <Select
                  value={f.lapse_each_period ? "period" : f.year_end}
                  onChange={(v) => set(v === "period" ? { lapse_each_period: true, year_end: "lapse", credit_at_start: true } : { lapse_each_period: false, year_end: v })}
                  options={[
                    ...(f.credit_method === "monthly" || f.credit_method === "quarterly"
                      ? [{ value: "period", label: `Unused days lapse at the end of each ${f.credit_method === "quarterly" ? "quarter" : "month"}` }]
                      : []),
                    ...opts(YEAR_END),
                  ]}
                />
              </Field>
              {(f.year_end === "carry_forward" || f.year_end === "carry_then_encash") && (
                <Field label="Carry forward up to" name="carry_max" info={SETTING_HELP["leave.carry_max"]} error={act.error} hint="Days; empty = all"><Num value={f.carry_max} onChange={(v) => set({ carry_max: v })} placeholder="All" /></Field>
              )}
              {f.year_end === "encash" && !f.lapse_each_period && (
                <Field label="Paid out" name="encash_frequency" info={SETTING_HELP["leave.encash_frequency"]} error={act.error} hint="What is left at the end of each period is paid with that period's salary">
                  <Select value={f.encash_frequency ?? "yearly"} onChange={(v) => set({ encash_frequency: v || "yearly" })} options={opts(PAY_OUT)} />
                </Field>
              )}
              {(f.year_end === "encash" || f.year_end === "carry_then_encash") && (
                <>
                  <Field label={f.year_end === "encash" && f.encash_frequency !== "yearly" ? "Encash up to (each time)" : "Encash up to"} name="encash_max" info={SETTING_HELP["leave.encash_max"]} error={act.error} hint="Days; empty = all"><Num value={f.encash_max} onChange={(v) => set({ encash_max: v })} placeholder="All" /></Field>
                  <Field label="Each encashed day pays" name="encash_rate" info={SETTING_HELP["leave.encash_rate"]} error={act.error} hint="Times one day's pay, such as 2 for twice">
                    <Num value={f.encash_rate} step={0.25} min={0.25} onChange={(v) => set({ encash_rate: v ?? 1 })} />
                  </Field>
                </>
              )}
            </div>
          </>
        )}

        <details className="more-opts">
        <summary>More options: notice, late requests, sandwich rule, who gets it</summary>
        <h3 className="set-head">Asking for it</h3>
        <div className="grid2">
          <Field label="Notice needed" name="min_notice_days" info={SETTING_HELP["leave.min_notice_days"]} error={act.error} hint="Days before the leave starts"><Num value={f.min_notice_days} step={1} onChange={(v) => set({ min_notice_days: v ?? 0 })} /></Field>
          <Field label="Most days in one request" name="max_consecutive_days" info={SETTING_HELP["leave.max_consecutive_days"]} error={act.error} hint="Empty = no limit"><Num value={f.max_consecutive_days} step={1} min={1} onChange={(v) => set({ max_consecutive_days: v })} placeholder="No limit" /></Field>
          <Field label="Can be asked for after the day, within" name="back_date_days" info={SETTING_HELP["leave.back_date_days"]} error={act.error} hint="Days; empty = not after the day">
            <Num value={f.back_date_days} step={1} onChange={(v) => set({ back_date_days: v })} placeholder="Not allowed" />
          </Field>
          <Field label="Sandwich rule" name="sandwich" info={SETTING_HELP["leave.sandwich"]} error={act.error} hint="When the rule is on in the policy">
            <Check label="Off days between leave days count as this leave" value={f.sandwich} onChange={(v) => set({ sandwich: v })} />
          </Field>
        </div>

        <h3 className="set-head">Who gets it</h3>
        <div className="grid2">
          <Field label="Employee types" name="employee_type_ids" info={SETTING_HELP["leave.employee_type_ids"]} error={act.error} hint="None chosen = all">
            <MultiSelect value={f.employee_type_ids ?? []} onChange={(v) => set({ employee_type_ids: v })} options={types.options} placeholder="All employee types" />
          </Field>
          <Field label="Categories" name="category_ids" info={SETTING_HELP["leave.category_ids"]} error={act.error} hint="None chosen = all">
            <MultiSelect value={f.category_ids ?? []} onChange={(v) => set({ category_ids: v })} options={cats.options} placeholder="All categories" />
          </Field>
          <Field label="Probation" name="after_probation" info={SETTING_HELP["leave.after_probation"]} error={act.error}><Check label="Only after probation ends" value={f.after_probation} onChange={(v) => set({ after_probation: v })} /></Field>
        </div>
        </details>
        <ErrorBox error={act.error} fields={KEYS as string[]} />
      </Modal>
      <ReasonDialog
        open={!!toggle}
        title={toggle?.state === "active" ? `Deactivate ${toggle?.name}?` : `Activate ${toggle?.name}?`}
        required={toggle?.state === "active"}
        onClose={() => setToggle(null)}
        onConfirm={flip}
        error={act.error}
        busy={act.busy}
      >
        {toggle?.state === "active" && <p className="muted" style={{ marginTop: 0 }}>No new requests or credits. Balances and approved leave stay.</p>}
      </ReasonDialog>
    </>
  );
}
