"use client";
import { createContext, useContext, useState } from "react";
import type { SettingMeta } from "@/components/SettingsForm";
import { Icon, MultiSelect, optLabel, Select } from "@/components/ui";
import { useList } from "@/lib/lookups";

type Meta = Record<string, SettingMeta & { "x-fixed"?: string; "x-actions"?: string[] }>;

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const WEEKS = ["1st", "2nd", "3rd", "4th", "5th"];
/** Regularisation request types (RG-02, core RG_TYPES). */
const RG_TYPES = ["missed_punch", "late_arrival", "early_check_out", "wrong_punch", "whole_day"];
const rgOptions = RG_TYPES.map((t) => ({ value: t, label: t }));

/** Toggle chips over a list of numbers (weekdays 1–7, weeks 1–5). */
function NumChips({ value, onChange, names, readOnly }: { value: number[]; onChange: (v: number[]) => void; names: string[]; readOnly?: boolean }) {
  return (
    <div className="chips">
      {names.map((n, i) => {
        const on = value.includes(i + 1);
        return (
          <button key={n} type="button" className={`chip${on ? " on" : ""}`} aria-pressed={on} disabled={readOnly}
            onClick={() => onChange(on ? value.filter((x) => x !== i + 1) : [...value, i + 1].sort((a, b) => a - b))}>
            {on && <span className="ms">check</span>}
            {n}
          </button>
        );
      })}
    </div>
  );
}

/** A list of values: type one and press Add (or Enter); each has a remove ×. Order is kept (debit orders). */
function TagList({ value, onChange, placeholder, readOnly, ordered }: { value: string[]; onChange: (v: string[]) => void; placeholder: string; readOnly?: boolean; ordered?: boolean }) {
  const [t, setT] = useState("");
  const add = () => {
    const x = t.trim();
    if (x && !value.includes(x)) onChange([...value, x]);
    setT("");
  };
  return (
    <div className="tag-list">
      {value.length > 0 && (
        <div className="chips">
          {value.map((x, i) => (
            <span key={x} className="chip on">
              {ordered && <b>{i + 1}.</b>} {x}
              {!readOnly && <button type="button" className="chip-x" aria-label={`Remove ${x}`} onClick={() => onChange(value.filter((y) => y !== x))}><Icon name="close" size={14} /></button>}
            </span>
          ))}
        </div>
      )}
      {!readOnly && (
        <div className="tag-add">
          <input value={t} placeholder={placeholder} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
          <button type="button" className="btn" onClick={add} disabled={!t.trim()}>Add</button>
        </div>
      )}
    </div>
  );
}

type Slab = { from: number; to: number | null; action: string };

/** Late or early slabs: rows of From (fills itself: grace + 1, or right after the row above) / To / Action. */
function Slabs({ value, onChange, grace, actions, readOnly }: { value: Slab[]; onChange: (v: Slab[]) => void; grace: number; actions: string[]; readOnly?: boolean }) {
  // Re-chain the From values so the rows always start after grace and run without gaps.
  const chain = (rows: Slab[]) => {
    let next = grace + 1;
    // "To" stays as typed (the server says when it ends before it starts); the next row starts right after it.
    return rows.map((r) => {
      const from = next;
      next = Math.max(r.to ?? from, from) + 1;
      return { ...r, from };
    });
  };
  const rows = chain(value);
  const set = (i: number, r: Partial<Slab>) => onChange(chain(rows.map((x, j) => (j === i ? { ...x, ...r } : x))));
  return (
    <div className="slabs">
      <div className="slab-row slab-head muted small"><span>From (min)</span><span>To (min)</span><span>Action</span><span /></div>
      {rows.map((r, i) => (
        <div key={i} className="slab-row">
          <input type="number" value={r.from} disabled aria-label={`Slab ${i + 1} from`} />
          <input type="number" value={r.to ?? ""} placeholder={i === rows.length - 1 ? "No end" : ""} disabled={readOnly} aria-label={`Slab ${i + 1} to`}
            onChange={(e) => set(i, { to: e.target.value === "" ? null : Number(e.target.value) })} />
          <Select value={r.action} onChange={(v) => set(i, { action: v })} disabled={readOnly} options={actions.map((a) => ({ value: a, label: a }))} aria-label={`Slab ${i + 1} action`} />
          {!readOnly ? <button type="button" className="icon-btn" aria-label={`Remove slab ${i + 1}`} onClick={() => onChange(chain(rows.filter((_, j) => j !== i)))}><Icon name="delete" /></button> : <span />}
        </div>
      ))}
      {!readOnly && rows.length < 5 && (
        <button type="button" className="btn" onClick={() => {
          const last = rows[rows.length - 1];
          const base = last ? rows.map((x, j) => (j === rows.length - 1 && x.to == null ? { ...x, to: x.from + 59 } : x)) : [];
          onChange(chain([...base, { from: 0, to: null, action: actions.includes("mark") ? "mark" : actions[0] }]));
        }}><Icon name="add" /> Add slab</button>
      )}
    </div>
  );
}

type Alt = { day: number; weeks: number[] };

/** Alternating weekly offs: a weekday and the weeks of the month it is off ("2nd and 4th Saturday"). */
function Alternating({ value, onChange, readOnly }: { value: Alt[]; onChange: (v: Alt[]) => void; readOnly?: boolean }) {
  const set = (i: number, a: Partial<Alt>) => onChange(value.map((x, j) => (j === i ? { ...x, ...a } : x)));
  return (
    <div className="stack" style={{ gap: 10 }}>
      {value.map((a, i) => (
        <div key={i} className="alt-row">
          <Select value={String(a.day)} onChange={(v) => set(i, { day: Number(v) })} disabled={readOnly} options={WEEKDAYS.map((d, j) => ({ value: String(j + 1), label: d }))} aria-label="Weekday" />
          <NumChips value={a.weeks} onChange={(w) => set(i, { weeks: w })} names={WEEKS} readOnly={readOnly} />
          {!readOnly && <button type="button" className="icon-btn" aria-label="Remove" onClick={() => onChange(value.filter((_, j) => j !== i))}><Icon name="delete" /></button>}
        </div>
      ))}
      {!readOnly && <div><button type="button" className="btn" onClick={() => onChange([...value, { day: 6, weeks: [2, 4] }])}><Icon name="add" /> Add day</button></div>}
    </div>
  );
}

/** Designations picked from the organisation's list (Shop closed exemptions). */
function Designations({ value, onChange, readOnly }: { value: string[]; onChange: (v: string[]) => void; readOnly?: boolean }) {
  const list = useList("designations");
  return <MultiSelect value={value} onChange={onChange} options={list.options} disabled={readOnly} placeholder="None" search />;
}

/** One number per request type (empty = no limit of its own). */
function PerType({ value, onChange, readOnly }: { value: Record<string, number>; onChange: (v: Record<string, number>) => void; readOnly?: boolean }) {
  return (
    <div className="per-type">
      {RG_TYPES.map((t) => (
        <label key={t}>
          <span>{optLabel(t)}</span>
          <input type="number" min={0} disabled={readOnly} value={value[t] ?? ""} placeholder="—"
            onChange={(e) => {
              const n = { ...value };
              if (e.target.value === "") delete n[t];
              else n[t] = Number(e.target.value);
              onChange(n);
            }} />
        </label>
      ))}
    </div>
  );
}

const SECTIONS: Record<string, string> = {
  PC: "Punch collection", SH: "Shifts and weekly offs", SC: "Shop open and close", FX: "Flexible hours", PR: "Punch reading", CN: "Late and early marks",
  LA: "Late arrival", EC: "Early check-out", EA: "Early arrival", MP: "Missed punches", DS: "Day status", UA: "Unapproved absence",
  RD: "Rounding", RG: "Regularisation", HD: "Holidays", PM: "Permissions", UL: "Uninformed leave", RV: "Daily review",
};

const LABELS: Record<string, Record<string, string>> = {
  early_counter: { combined: "Together", separate: "Separately" },
  flexible_mode: { strict: "Strict: only time inside the shift's band", lenient: "Lenient: all time between punches" },
  reading_mode: { direction_tagged: "Every valid check-in and check-out", first_in_last_out: "First check-in and last check-out" },
  review_by: { reporting_manager: "Reporting manager (HR sees everyone)", branch_manager: "Branch manager (HR sees everyone)", hr_only: "HR only" },
  late_to_permission: { off: "Off: keep the late mark", suggest: "Suggest: preselect a permission in the daily review", automatic: "Automatic: apply a permission while the allowance lasts" },
  early_to_permission: { off: "Off: keep the early mark", suggest: "Suggest: preselect a permission in the daily review", automatic: "Automatic: apply a permission while the allowance lasts" },
};
/** Late in / early out to permission lives with the allowance, in Permissions. */
const IN_PERMISSIONS = ["late_to_permission", "early_to_permission"];

/** Early count settings shared with late ones when marks are counted together. */
const SHARED_WHEN_TOGETHER = ["early_count_penalty", "early_free_marks", "early_penalty_every", "early_penalty_size", "early_counter_reset"];

/**
 * The policy schema made into the editor: fixed platform rules hidden, sections by BRD prefix, the late/early
 * counter first, and proper controls in place of the JSON boxes.
 */
export function policyMeta(props?: Meta): Record<string, SettingMeta> | undefined {
  if (!props) return undefined;
  const out: Record<string, SettingMeta> = {};
  const put = (k: string, m: SettingMeta) => (out[k] = m);
  // The schema's keys come unordered: order by section (as in SECTIONS), then BRD code. The late/early counter
  // gets its own section ahead of late arrival.
  const order = Object.keys(SECTIONS);
  const sec = (k: string, code: string) => (k === "early_counter" ? "CN" : IN_PERMISSIONS.includes(k) ? "PM" : code.slice(0, 2));
  const rank = (k: string, code: string) => { const i = order.indexOf(sec(k, code)); return i < 0 ? order.length : i; };
  const entries = Object.entries(props)
    .filter(([, m]) => !m["x-fixed"])
    .sort(([ka, a], [kb, b]) => rank(ka, a["x-code"] ?? "") - rank(kb, b["x-code"] ?? "") || (a["x-code"] ?? "").localeCompare(b["x-code"] ?? "", undefined, { numeric: true }));
  // Fixed platform rules stay in the stored document but are never shown.
  for (const [k, m] of Object.entries(props)) if (m["x-fixed"]) put(k, { ...m, when: () => false });
  for (const [k, m0] of entries) {
    if (k === "early_counter") {
      put(k, { ...m0, section: SECTIONS.CN, title: "Count late and early marks", desc: "Together: one set of free marks and penalties for both. Separately: each has its own.", labels: LABELS.early_counter });
      continue;
    }
    const code = m0["x-code"] ?? "";
    const m: SettingMeta = { ...m0, section: SECTIONS[sec(k, code)] ?? "Other", labels: LABELS[k] };
    if (code.startsWith("PM-")) m.when = (v) => v.late_to_permission !== "off" || v.early_to_permission !== "off";
    if (code.startsWith("BK-")) m.when = () => false; // breaks live on the shift now
    if (SHARED_WHEN_TOGETHER.includes(k)) m.when = (v) => v.early_counter !== "combined";
    if (code.startsWith("FX-")) m.desc = "Applies to flexible shifts only.";
    switch (k) {
      case "weekly_off_days":
        m.title = "Fixed weekly off days";
        m.custom = (v, set, ro) => <NumChips value={(v as number[]) ?? []} onChange={set} names={WEEKDAYS} readOnly={ro} />;
        m.when = (v) => v.weekly_off_mode === "fixed";
        break;
      case "weekly_off_alternating":
        m.title = "Alternating weekly offs";
        m.custom = (v, set, ro) => <Alternating value={(v as Alt[]) ?? []} onChange={set} readOnly={ro} />;
        m.when = (v) => v.weekly_off_mode === "alternating";
        break;
      case "rg_types":
      case "rg_auto_approve_types":
      case "rg_attachment_required_types":
        m.custom = (v, set, ro) => <MultiSelect value={(v as string[]) ?? []} onChange={set} options={rgOptions} disabled={ro} placeholder="None" />;
        break;
      case "shop_close_exempt_designations":
        m.desc = "For example security, who stay after closing.";
        m.custom = (v, set, ro) => <Designations value={(v as string[]) ?? []} onChange={set} readOnly={ro} />;
        m.when = (v) => v.shop_close_applies !== false;
        break;
      case "rg_limit_per_type":
        m.custom = (v, set, ro) => <PerType value={(v as Record<string, number>) ?? {}} onChange={set} readOnly={ro} />;
        break;
      case "web_allowed_ips":
        m.custom = (v, set, ro) => <TagList value={(v as string[]) ?? []} onChange={set} placeholder="e.g. 203.0.113.7 or 203.0.113.0/24" readOnly={ro} />;
        m.when = (v) => !!v.web_ip_restricted;
        break;
      case "late_reasons":
        m.custom = (v, set, ro) => <TagList value={(v as string[]) ?? []} onChange={set} placeholder="e.g. Traffic" readOnly={ro} />;
        break;
      case "debit_order":
      case "penalty_own_order":
        m.title = k === "debit_order" ? "Debit order" : m.title;
        m.desc = "Leave types in the order they are used; the list ends in loss_of_pay.";
        m.custom = (v, set, ro) => <TagList value={(v as string[]) ?? []} onChange={set} placeholder="Leave type code" readOnly={ro} ordered />;
        if (k === "penalty_own_order") m.when = (v) => v.penalty_order === "own";
        break;
      case "late_slabs":
      case "early_slabs": {
        const actions = (m0["x-actions"] ?? []).filter((a) => k === "late_slabs" || a !== "hold_check_in");
        const grace = k === "late_slabs" ? "late_grace_minutes" : "early_grace_minutes";
        m.custom = (v, set, ro) => <SlabsFor k={grace} value={(v as Slab[]) ?? []} set={set} actions={actions} readOnly={ro} />;
        break;
      }
    }
    put(k, m);
  }
  return out;
}

// The slab editor needs the grace from the same document; SettingsForm passes only the one value, so the editor
// reads the whole document from this context (the version editor provides it).
export const GraceContext = createContext<Record<string, unknown>>({});
function SlabsFor({ k, value, set, actions, readOnly }: { k: string; value: Slab[]; set: (v: unknown) => void; actions: string[]; readOnly?: boolean }) {
  const values = useContext(GraceContext);
  return <Slabs value={value} onChange={set} grace={Number(values[k] ?? 0)} actions={actions} readOnly={readOnly} />;
}
