"use client";
import { KeyboardEvent as ReactKeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { Button, Card, ErrorBox, Field, Icon, Loading, Modal, PageHead, ReasonDialog, Select, Table, TabTools, useDraft, useRowFilters, Float } from "@/components/ui";
import { api } from "@/lib/api";
import { today, useAction, useApi, useCan } from "@/lib/hooks";
import { useBranches, useList, useShifts } from "@/lib/lookups";
import { addDays, hhmm, Outcome } from "../_shared";
import { DateInput } from "@/components/DateTime";

type Entry = { shift_id?: string | null; code?: string | null; is_weekly_off?: boolean; source?: string; holiday?: { name: string; kind: string } };
type Row = {
  employee: {
    id: string; employee_code: string; full_name: string; branch?: string | null; department?: string | null; designation?: string | null; employee_type?: string | null; category?: string | null;
    /** Record version (If-Match), the default shift and the shift per weekday (Monday first) on the first day shown. */
    version?: number; default_shift_id?: string | null; weekday_shift_ids?: (string | null)[] | null;
  };
  entries: Record<string, Entry>;
};
/** Fields the Employee column can be filtered by (Excel-style, from its header). */
const EMP_FILTERS: { label: string; get: (r: Row) => string | null | undefined }[] = [
  { label: "Name", get: (r) => r.employee.full_name },
  { label: "Code", get: (r) => r.employee.employee_code },
  { label: "Branch", get: (r) => r.employee.branch },
  { label: "Department", get: (r) => r.employee.department },
  { label: "Designation", get: (r) => r.employee.designation },
  { label: "Employee type", get: (r) => r.employee.employee_type },
  { label: "Category", get: (r) => r.employee.category },
];
type View = { from: string; to: string; rows: Row[]; next_cursor: string | null; past_changes?: boolean; today?: string };
type ShiftItem = { id: string; code: string; name: string; current: { start_time: string; end_time: string } | null };
/** What a cell is set to: a shift, a weekly off, or nothing (no roster entry: the default shift applies). */
type Value = { shift_id: string } | { off: true } | null;
type Pos = { r: number; c: number };

const dates = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 62; d = addDays(d, 1)) out.push(d);
  return out;
};
const GRID_DAYS = 14;
const key = (emp: string, date: string) => `${emp}|${date}`;
const same = (a: Value, b: Value) => JSON.stringify(a) === JSON.stringify(b);
/** A rostered entry's value; a default shift or an empty day is "nothing". */
const valueOf = (e?: Entry): Value => (!e || e.source === "default" ? null : e.is_weekly_off ? { off: true } : e.shift_id ? { shift_id: e.shift_id } : null);
// Soft tints per shift, picked by its position in the shift list.
const TINTS = ["#fde2d4", "#d9e8fb", "#e6dcfa", "#fbe3e3", "#dff3e4", "#fdf1c7", "#d8f1f4", "#f3dcef"];

/** "14 Dec", or "27 Dec 2026" with the year. */
const fmtDay = (d: string, year = false) =>
  new Date(d + "T00:00:00").toLocaleDateString("en-IN", year ? { day: "numeric", month: "short", year: "numeric" } : { day: "numeric", month: "short" });

export default function Roster() {
  const can = useCan();
  const manage = can("attendance.roster.manage");
  const branches = useBranches();
  const departments = useList("departments");
  const shifts = useShifts();
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(addDays(today(), 30));
  // Grid: two weeks from `from`. List: any range up to 62 days, one shift per employee for the whole range.
  // Grid: two weeks. List: one shift per employee over a range. Week: a shift per weekday (Mon–Sun).
  // List and Week with no end date change the employee's default from the start date instead of rostering days.
  const [mode, setMode] = useState<"grid" | "list" | "week">("grid");
  const until = mode === "grid" ? addDays(from, GRID_DAYS - 1) : to || addDays(from, mode === "week" ? 6 : GRID_DAYS - 1);
  const [branch, setBranch] = useState("");
  const [dept, setDept] = useState("");
  // Date range, branch and department apply on Submit (not while there are unsaved changes).
  const dr = useDraft({ from, to, branch, dept }, (v) => {
    if (Object.keys(pending).length) return;
    setFrom(v.from); setTo(v.to); setBranch(v.branch); setDept(v.dept); setCursor(undefined);
  });
  const [cursor, setCursor] = useState<string | undefined>();
  const view = useApi<View>("/attendance/roster", { from, to: until, branch_id: branch, department_id: dept, cursor });
  const [dialog, setDialog] = useState<null | "copy" | "rotation">(null);
  const [outcome, setOutcome] = useState<any>(null);

  // Unsaved changes, by employee|date. Save sends them in one go.
  const [pending, setPending] = useState<Record<string, Value>>({});
  const [anchor, setAnchor] = useState<Pos | null>(null);
  const [focus, setFocus] = useState<Pos | null>(null);
  const [dragging, setDragging] = useState(false);
  const [clip, setClip] = useState<Value[][] | null>(null);
  const [editor, setEditor] = useState<{ at: DOMRect } | null>(null);
  const [asking, setAsking] = useState(false);
  const save = useAction();
  const grid = useRef<HTMLDivElement>(null);
  const clipEvent = useRef(false);

  // Grid filters (search, a shift on any day) and the rows ticked for a bulk change.
  const [gq, setGq] = useState("");
  const [gHas, setGHas] = useState("");
  const [gSel, setGSel] = useState<Set<string>>(new Set());
  const [gBulk, setGBulk] = useState("");
  const [gKeepOffs, setGKeepOffs] = useState(true);
  const base = useMemo(() => {
    const k = gq.trim().toLowerCase();
    return (view.data?.rows ?? []).filter((r) => {
      if (k && !`${r.employee.full_name} ${r.employee.employee_code}`.toLowerCase().includes(k)) return false;
      if (!gHas) return true;
      return dates(from, until).some((d) => {
        const v = valueOf(r.entries[d]);
        return gHas === "none" ? !v : gHas === "off" ? !!v && "off" in v : !!v && "shift_id" in v && v.shift_id === gHas;
      });
    });
  }, [view.data, gq, gHas, from, until]);
  const days = dates(from, until);
  const list = (shifts.data?.items ?? []) as ShiftItem[];
  const byId = useMemo(() => Object.fromEntries(list.map((s, i) => [s.id, { ...s, tint: TINTS[i % TINTS.length] }])), [list]);
  const time = (id: string) => (byId[id]?.current ? `${hhmm(byId[id].current!.start_time)}–${hhmm(byId[id].current!.end_time)}` : "");
  const gf = useRowFilters(base, EMP_FILTERS);
  const rows = gf.filtered;
  const [empMenu, setEmpMenu] = useState<DOMRect | null>(null);

  // OR-05: dates before today stay as they are unless Settings → Organisation allows past changes.
  const pastOk = !!view.data?.past_changes;
  const todayIs = view.data?.today ?? today();
  const locked = (c: number) => !pastOk && days[c] < todayIs;
  const [note, setNote] = useState("");
  const saved = (r: number, c: number) => valueOf(rows[r]?.entries[days[c]]);
  const current = (r: number, c: number): Value => {
    const k = key(rows[r].employee.id, days[c]);
    return k in pending ? pending[k] : saved(r, c);
  };
  const set = (cells: [number, number, Value][]) => {
    const past = cells.filter(([, c]) => days[c] && locked(c)).length;
    setNote(past ? `${past} past day${past === 1 ? "" : "s"} left as they are: shifts can't be assigned to past dates. An admin can allow it in Settings → Organisation.` : "");
    setPending((p) => {
      const n = { ...p };
      for (const [r, c, v] of cells) {
        if (!rows[r] || !days[c] || locked(c)) continue;
        const k = key(rows[r].employee.id, days[c]);
        if (same(v, saved(r, c))) delete n[k];
        else n[k] = v;
      }
      return n;
    });
  };

  // The selection: the rectangle between the anchor and the focus.
  const box = anchor && focus ? { r0: Math.min(anchor.r, focus.r), r1: Math.max(anchor.r, focus.r), c0: Math.min(anchor.c, focus.c), c1: Math.max(anchor.c, focus.c) } : null;
  const inBox = (r: number, c: number) => !!box && r >= box.r0 && r <= box.r1 && c >= box.c0 && c <= box.c1;
  const selected = box ? (box.r1 - box.r0 + 1) * (box.c1 - box.c0 + 1) : 0;
  const each = (f: (r: number, c: number) => void) => { if (box) for (let r = box.r0; r <= box.r1; r++) for (let c = box.c0; c <= box.c1; c++) f(r, c); };
  const fill = (v: Value) => { const out: [number, number, Value][] = []; each((r, c) => out.push([r, c, v])); set(out); };

  // A new period or filter: the grid is a new sheet.
  useEffect(() => { setAnchor(null); setFocus(null); setEditor(null); }, [from, until, branch, dept, cursor, gq, gHas, rows.length]);
  useEffect(() => setGSel(new Set()), [from, until, branch, dept, cursor]);
  const allTicked = rows.length > 0 && rows.every((r) => gSel.has(r.employee.id));
  const tickAll = () => setGSel(allTicked ? new Set() : new Set(rows.map((r) => r.employee.id)));
  const tick = (id: string) => setGSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  // Bulk: the chosen shift (or week off) on every day shown for the ticked employees; weekly offs kept if asked.
  const setTicked = () => {
    const v: Value = gBulk === "off" ? { off: true } : { shift_id: gBulk };
    const out: [number, number, Value][] = [];
    rows.forEach((row, r) => {
      if (!gSel.has(row.employee.id)) return;
      days.forEach((d, c) => {
        if (gKeepOffs && gBulk !== "off" && row.entries[d]?.is_weekly_off) return;
        out.push([r, c, v]);
      });
    });
    set(out);
    setGSel(new Set());
  };
  useEffect(() => {
    const up = () => setDragging(false);
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  }, []);
  // Esc drops the selection wherever the focus is (the pop-up handles its own Esc).
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !editor && (setAnchor(null), setFocus(null));
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [editor]);
  // Leaving with unsaved changes asks first.
  const dirty = Object.keys(pending).length;
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const label = (v: Value) => (!v ? "" : "off" in v ? "Week off" : byId[v.shift_id]?.code ?? "?");
  // Copy puts the block on the clipboard as text (shift codes, tab separated), so it pastes into another week,
  // another screen or Excel; a cell showing the default shift copies as that shift.
  const shown = (r: number, c: number): Value => {
    const v = current(r, c);
    if (v) return v;
    const e = rows[r]?.entries[days[c]];
    return e?.source === "default" && e.shift_id ? { shift_id: e.shift_id } : null;
  };
  const copy = (data?: DataTransfer | null) => {
    if (!box) return;
    const out: Value[][] = [];
    for (let r = box.r0; r <= box.r1; r++) { const line: Value[] = []; for (let c = box.c0; c <= box.c1; c++) line.push(shown(r, c)); out.push(line); }
    setClip(out);
    const text = out.map((l) => l.map(label).join("\t")).join("\n");
    if (data) data.setData("text/plain", text);
    else navigator.clipboard?.writeText(text).catch(() => {});
    setNote(`${out.length * out[0].length} cell${out.length * out[0].length === 1 ? "" : "s"} copied. Select where to paste and press Ctrl + V.`);
  };
  // Text from the clipboard → cells: a shift code, "Week off" / "WO" / "Off"; an empty or unknown cell is skipped (undefined).
  const fromText = (text: string): (Value | undefined)[][] => {
    const byCode = Object.fromEntries(list.map((s) => [s.code.toLowerCase(), s.id]));
    return text.replace(/\r/g, "").replace(/\n$/, "").split("\n").map((line) => line.split("\t").map((t) => {
      const k = t.trim().toLowerCase().split(" ")[0];
      if (!k) return undefined;
      if (["week", "wo", "off", "weekoff"].includes(k)) return { off: true } as Value;
      return byCode[k] ? { shift_id: byCode[k] } : undefined;
    }));
  };
  // Paste: one copied cell fills the selection; a block lands at the selection's top-left (tiled over a bigger selection).
  const paste = (text?: string) => {
    if (!box) return;
    const ours = clip && text !== undefined && text.trim() === clip.map((l) => l.map(label).join("\t")).join("\n").trim();
    const block: (Value | undefined)[][] | null = text !== undefined && !ours ? fromText(text) : clip;
    if (!block?.length || !block[0].length) return;
    const clip2 = block;
    const h = clip2.length, w = clip2[0].length;
    const rs = Math.max(h, box.r1 - box.r0 + 1), cs = Math.max(w, box.c1 - box.c0 + 1);
    const out: [number, number, Value][] = [];
    for (let i = 0; i < rs; i++) for (let j = 0; j < cs; j++) {
      const v = clip2[i % h][j % w];
      if (v !== undefined) out.push([box.r0 + i, box.c0 + j, v]);
    }
    if (!out.length) { setNote("Nothing to paste: use shift codes such as GEN, or Week off."); return; }
    set(out);
    setFocus({ r: Math.min(rows.length - 1, box.r0 + rs - 1), c: Math.min(days.length - 1, box.c0 + cs - 1) });
  };
  const openEditor = (r: number, c: number) => {
    const td = grid.current?.querySelector<HTMLElement>(`[data-cell="${r}-${c}"]`);
    if (td) setEditor({ at: td.getBoundingClientRect() });
  };
  const move = (dr: number, dc: number, extend: boolean) => {
    const f = focus ?? { r: 0, c: 0 };
    const n = { r: Math.max(0, Math.min(rows.length - 1, f.r + dr)), c: Math.max(0, Math.min(days.length - 1, f.c + dc)) };
    setFocus(n);
    if (!extend) setAnchor(n);
    grid.current?.querySelector(`[data-cell="${n.r}-${n.c}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  const keys = (e: ReactKeyboardEvent) => {
    if (!manage || editor || !rows.length) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const arrows: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Tab: [0, e.shiftKey ? -1 : 1] };
    if (arrows[e.key]) { e.preventDefault(); move(...arrows[e.key], e.shiftKey && e.key !== "Tab"); }
    else if (ctrl && e.key.toLowerCase() === "a") { e.preventDefault(); setAnchor({ r: 0, c: 0 }); setFocus({ r: rows.length - 1, c: days.length - 1 }); }
    // Ctrl + C / X / V: the browser's copy, cut and paste events (below) carry the clipboard text; where a browser
    // doesn't fire them on the grid, the shortcut does the same with the grid's own copy a moment later.
    else if (ctrl && ["c", "x", "v"].includes(e.key.toLowerCase())) {
      const k = e.key.toLowerCase();
      clipEvent.current = false;
      setTimeout(() => {
        if (clipEvent.current) return;
        if (k === "v") paste();
        else { copy(); if (k === "x") fill(null); }
      }, 60);
    }
    else if (ctrl && e.key.toLowerCase() === "z") { e.preventDefault(); setPending({}); }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); fill(null); }
    else if ((e.key === "Enter" || e.key === "F2") && focus) { e.preventDefault(); openEditor(focus.r, focus.c); }
    else if (e.key === "Escape") { setAnchor(null); setFocus(null); }
  };

  // Save: shifts and weekly offs in one call; cleared days (back to the default shift) need a reason.
  const clears = Object.entries(pending).filter(([, v]) => v === null).map(([k]) => k.split("|") as [string, string]);
  const commit = (reason?: string) =>
    save.run(async () => {
      const entries = Object.entries(pending).filter(([, v]) => v !== null).map(([k, v]) => {
        const [employee_id, work_date] = k.split("|");
        return { employee_id, work_date, shift_id: v && "shift_id" in v ? v.shift_id : null, is_weekly_off: !!v && "off" in v };
      });
      const total = { applied: 0, unchanged: 0, removed: 0, failed: [] as any[] };
      for (let i = 0; i < entries.length; i += 2000) {
        const r = await api<any>("/attendance/roster", { method: "PUT", body: { entries: entries.slice(i, i + 2000) } });
        total.applied += r.applied ?? 0; total.unchanged += r.unchanged ?? 0; total.failed.push(...(r.failed ?? []));
      }
      // Cleared days, one call per employee per run of days in a row.
      const byEmp: Record<string, string[]> = {};
      for (const [e, d] of clears) (byEmp[e] ??= []).push(d);
      for (const [e, ds] of Object.entries(byEmp)) {
        ds.sort();
        let start = ds[0];
        for (let i = 1; i <= ds.length; i++) {
          if (i < ds.length && ds[i] === addDays(ds[i - 1], 1)) continue;
          const r = await api<any>("/attendance/roster/entries", { method: "DELETE", body: { employee_id: e, from: start, to: ds[i - 1], reason } });
          total.removed += r.removed ?? 0;
          start = ds[i];
        }
      }
      return total;
    }).then((r) => {
      if (!r) return;
      setOutcome(clears.length ? r : { ...r, removed: undefined });
      setPending({});
      setAsking(false);
      view.reload();
    });

  const done = (o: any) => { setOutcome(o); setDialog(null); view.reload(); };
  const editing = box && focus;

  return (
    <>
      <PageHead title="Roster">
        {manage && mode === "grid" && (
          <>
            <Button icon="content_copy" disabled={!!dirty} onClick={() => setDialog("copy")}>Copy week</Button>
            <Button icon="autorenew" disabled={!!dirty} onClick={() => setDialog("rotation")}>Rotation</Button>
            {/* Always shown, so the toolbar keeps its size and the grid doesn't move under the pointer. */}
            <Button icon="undo" disabled={!dirty} onClick={() => setPending({})}>Discard</Button>
            <Button kind="main" icon="save" style={{ minWidth: 180 }} disabled={!dirty || save.busy} onClick={() => (clears.length ? setAsking(true) : commit())}>
              {save.busy ? "Saving…" : dirty ? `Save ${dirty} change${dirty === 1 ? "" : "s"}` : "Save"}
            </Button>
          </>
        )}
      </PageHead>
      <TabTools>
        <Field label="View">
          <Select value={mode} onChange={(v) => { if (dirty) return; setMode((v || "grid") as "grid" | "list" | "week"); setCursor(undefined); }}
            options={[{ value: "grid", label: "Grid (2 weeks)" }, { value: "list", label: "Dropdown (date range)" }, { value: "week", label: "Week pattern (Mon–Sun)" }]} />
        </Field>
        {mode === "grid" ? (
          <Field label="From">
            <div className="row xl-weeknav">
              <button type="button" className="icon-btn" aria-label="Previous two weeks" disabled={!!dirty} onClick={() => { setFrom(addDays(from, -GRID_DAYS)); setCursor(undefined); }}><Icon name="chevron_left" /></button>
              <DateInput value={dr.draft.from} disabled={!!dirty} onChange={(e) => dr.setDraft({ ...dr.draft, from: e.target.value })} />
              <button type="button" className="icon-btn" aria-label="Next two weeks" disabled={!!dirty} onClick={() => { setFrom(addDays(from, GRID_DAYS)); setCursor(undefined); }}><Icon name="chevron_right" /></button>
              <span className="xl-range">to {fmtDay(addDays(from, GRID_DAYS - 1), true)}</span>
            </div>
          </Field>
        ) : (
          <>
            <Field label="Start date"><DateInput value={dr.draft.from} onChange={(e) => dr.setDraft({ ...dr.draft, from: e.target.value })} /></Field>
            <Field label="End date (empty = new default)">
              <DateInput value={dr.draft.to} min={dr.draft.from} max={addDays(dr.draft.from, 61)} onChange={(e) => dr.setDraft({ ...dr.draft, to: e.target.value })} />
            </Field>
          </>
        )}
        <Field label="Branch"><Select value={dr.draft.branch} onChange={(v) => dr.setDraft({ ...dr.draft, branch: v })} options={branches.options} placeholder="Any" /></Field>
        <Field label="Department"><Select value={dr.draft.dept} onChange={(v) => dr.setDraft({ ...dr.draft, dept: v })} options={departments.options} placeholder="Any" /></Field>
        {dr.submit}
      </TabTools>
      <Outcome value={outcome} />
      <ErrorBox error={view.error || save.error} />
      {mode === "week" ? (
        <WeekPattern rows={view.data?.rows} from={from} to={to} shifts={list} manage={manage} pastOk={pastOk}
          onDone={(o) => { setOutcome(o); view.reload(); }} />
      ) : mode === "list" ? (
        <RangeList rows={view.data?.rows} days={days} openEnded={!to} shifts={list} manage={manage} pastOk={pastOk} label={(id) => byId[id] ? `${byId[id].code} ${time(id)}` : "Shift"}
          onDone={(o) => { setOutcome(o); view.reload(); }} />
      ) : (
      <Card pad={false}>
        <div className="row" style={{ padding: "10px 16px", gap: 10, borderBottom: "1px solid var(--border)", flexWrap: "wrap" }}>
          <label className="xl-search"><Icon name="search" /><input type="search" placeholder="Name or code" aria-label="Search employee" value={gq} onChange={(e) => setGq(e.target.value)} /></label>
          <div style={{ width: 240 }}>
            <Select value={gHas} onChange={setGHas} placeholder="Any shift"
              options={[...list.map((x) => ({ value: x.id, label: `Has ${x.code} · ${x.name}` })), { value: "off", label: "Has a week off" }, { value: "none", label: "Has days not rostered" }]} />
          </div>
          {(gq || gHas) && <Button kind="link" onClick={() => { setGq(""); setGHas(""); }}>Clear</Button>}
          {EMP_FILTERS.filter((c) => gf.picked(c.label)).map((c) => (
            <span key={c.label} className="xl-fchip">
              <button type="button" onClick={(e) => gf.openAt(c.label, e.currentTarget.getBoundingClientRect())}>{c.label} · {gf.picked(c.label)}</button>
              <button type="button" aria-label={`Remove the ${c.label} filter`} onClick={() => gf.clearOne(c.label)}><Icon name="close" /></button>
            </span>
          ))}
          {gf.active && <Button kind="link" onClick={gf.clear}>Clear filters</Button>}
          {!(manage && gSel.size > 0) && view.data && <span className="muted small" style={{ marginLeft: "auto" }}>{gf.active ? `${rows.length} of ${base.length}` : rows.length} employee{rows.length === 1 ? "" : "s"}</span>}
          {manage && gSel.size > 0 && (
            <>
              <b className="small" style={{ marginLeft: "auto" }}>{gSel.size} selected</b>
              <div style={{ minWidth: 260 }}>
                <Select value={gBulk} onChange={setGBulk} placeholder="Choose a shift…"
                  options={[...list.map((x) => ({ value: x.id, label: `${x.code} · ${x.name}${x.current ? ` (${hhmm(x.current.start_time)}–${hhmm(x.current.end_time)})` : ""}` })), { value: "off", label: "Week off" }]} />
              </div>
              <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={gKeepOffs} onChange={(e) => setGKeepOffs(e.target.checked)} /> Keep weekly offs</label>
              <Button kind="main" disabled={!gBulk} onClick={setTicked}>Set for selected</Button>
              <Button kind="link" onClick={() => setGSel(new Set())}>Clear selection</Button>
            </>
          )}
        </div>
        {!view.data ? (
          <Loading />
        ) : (
          <div className="table-wrap xl-wrap" ref={grid} tabIndex={0} onKeyDown={keys}
            onCopy={(e) => { if (!manage || editor || !box) return; clipEvent.current = true; e.preventDefault(); copy(e.clipboardData); }}
            onCut={(e) => { if (!manage || editor || !box) return; clipEvent.current = true; e.preventDefault(); copy(e.clipboardData); fill(null); }}
            onPaste={(e) => { if (!manage || editor || !box) return; clipEvent.current = true; e.preventDefault(); paste(e.clipboardData.getData("text/plain")); }}>
            <table className="xl">
              <thead>
                <tr>
                  <th className="xl-emp">
                    <span className="xl-person">
                      {manage && <input type="checkbox" aria-label="Select all shown" checked={allTicked} onChange={tickAll} />}
                      Employee
                      <button type="button" className={`th-filter${gf.active ? " on" : ""}`} title="Filter employees" aria-label="Filter employees"
                        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setEmpMenu((m) => (m ? null : r)); }}>
                        <Icon name="filter_list" />
                      </button>
                    </span>
                  </th>
                  {days.map((d) => {
                    const w = new Date(d + "T00:00:00").getDay();
                    return (
                      <th key={d} className={w === 0 ? "sun" : undefined}>
                        <span className="xl-dow">{new Date(d + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short" })}</span>
                        <span className="xl-date">{+d.slice(8)}</span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, r) => (
                  <tr key={row.employee.id}>
                    <td className="xl-emp">
                      <span className="xl-person">
                        {manage && <input type="checkbox" aria-label={`Select ${row.employee.full_name}`} checked={gSel.has(row.employee.id)} onChange={() => tick(row.employee.id)} />}
                        <span>
                          <b title={row.employee.full_name}>{row.employee.full_name}</b>
                          <span className="muted small">{row.employee.employee_code}</span>
                        </span>
                      </span>
                    </td>
                    {days.map((d, c) => {
                      const e = row.entries[d];
                      const k = key(row.employee.id, d);
                      const changed = k in pending;
                      const v = current(r, c);
                      const def = !changed && e?.source === "default" && e.shift_id;
                      const sel = inBox(r, c);
                      const edge = box && sel ? [r === box.r0 && "t", r === box.r1 && "b", c === box.c0 && "l", c === box.c1 && "r"].filter(Boolean).join(" ") : "";
                      return (
                        <td
                          key={d}
                          data-cell={`${r}-${c}`}
                          className={["xl-cell", sel && "sel", edge, focus?.r === r && focus?.c === c && "focus", changed && "changed", locked(c) && "past"].filter(Boolean).join(" ")}
                          title={[e?.holiday && `${e.holiday.name} (${e.holiday.kind})`, def && "Default shift (not rostered)", changed && "Not saved yet"].filter(Boolean).join(" · ") || undefined}
                          onMouseDown={manage ? (ev) => {
                            if (ev.button !== 0) return;
                            grid.current?.focus({ preventScroll: true });
                            if (ev.shiftKey && anchor) setFocus({ r, c });
                            else { setAnchor({ r, c }); setFocus({ r, c }); setDragging(true); }
                          } : undefined}
                          onMouseEnter={dragging ? () => setFocus({ r, c }) : undefined}
                          onDoubleClick={manage ? () => { setAnchor((a) => (inBox(r, c) ? a : { r, c })); setFocus((f) => (inBox(r, c) ? f : { r, c })); openEditor(r, c); } : undefined}
                        >
                          {v && "off" in v ? (
                            <span className="xl-chip off">Week off</span>
                          ) : v && "shift_id" in v ? (
                            <span className="xl-chip" style={{ background: byId[v.shift_id]?.tint }}>
                              <b>{byId[v.shift_id]?.code ?? "Shift"}</b> <small>{time(v.shift_id)}</small>
                            </span>
                          ) : def ? (
                            <span className="xl-chip def"><b>{e!.code}</b> <small>{time(e!.shift_id!)}</small></span>
                          ) : e?.holiday ? (
                            <span className="xl-chip hol">{e.holiday.name}</span>
                          ) : (
                            <span className="xl-empty" aria-label="Not rostered" />
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length && <div className="empty">No employees match.</div>}
          </div>
        )}
      </Card>
      )}
      {empMenu && (
        <EmpFilterMenu at={empMenu} fields={EMP_FILTERS.map((c) => ({ label: c.label, n: gf.picked(c.label) }))} onClose={() => setEmpMenu(null)}
          onPick={(label) => { gf.openAt(label, empMenu); setEmpMenu(null); }} />
      )}
      {gf.popup}
      <div className="row" style={{ marginTop: 12 }}>
        {cursor && <Button onClick={() => setCursor(undefined)}>First page</Button>}
        {view.data?.next_cursor && <Button onClick={() => setCursor(view.data!.next_cursor!)}>Next 100 employees</Button>}
        {mode === "grid" && (
          <div className="xl-legend">
            <span><span className="xl-chip def"><b>A</b></span> Default shift, not rostered</span>
            <span><span className="xl-chip hol">Holiday</span></span>
            <span><span className="xl-swatch changed" /> Not saved yet</span>
            {manage && <span className="xl-keys" title="Click a cell to select it · Shift + click to extend · Double click to assign · Ctrl + C / Ctrl + V to copy and paste · Del to clear"><Icon name="keyboard" /> Shortcuts</span>}
          </div>
        )}
      </div>

      {manage && mode === "grid" && editing && !editor && (
        <div className="xl-toast" role="status">
          <b>{selected} cell{selected === 1 ? "" : "s"} selected</b>
          <span><kbd>Shift + click</kbd> Extend</span>
          <span><kbd>Double click</kbd> Assign</span>
          <span><kbd>Ctrl + A</kbd> Select all</span>
          <span><kbd>Ctrl + C</kbd> / <kbd>Ctrl + V</kbd> Copy, paste</span>
          <span><kbd>Esc</kbd> Cancel</span>
          {note && <span className="xl-note">{note}</span>}
          <button className="icon-btn" aria-label="Clear selection" onClick={() => { setAnchor(null); setFocus(null); }}><Icon name="close" /></button>
        </div>
      )}
      {editor && box && focus && (
        <CellEditor
          at={editor.at}
          title={selected === 1 ? rows[focus.r].employee.full_name : `${box.r1 - box.r0 + 1} employees`}
          day={new Date(days[focus.c] + "T00:00:00").toLocaleDateString("en-IN", selected === 1 ? { weekday: "long", day: "numeric", month: "short" } : { day: "numeric", month: "short" }) + (box.c1 > box.c0 ? ` – ${new Date(days[box.c1] + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : "")}
          count={selected}
          value={current(focus.r, focus.c)}
          shifts={list.map((s) => ({ id: s.id, code: s.code, name: s.name, time: time(s.id), tint: byId[s.id].tint }))}
          weekday={new Date(days[focus.c] + "T00:00:00").toLocaleDateString("en-IN", { weekday: "long" })}
          onAssign={(v) => { fill(v); setEditor(null); grid.current?.focus({ preventScroll: true }); }}
          onWeekOff={(nth) => {
            // Weekly off on this weekday for the selected employees, across the period: every one, or the nth in its month.
            const w = new Date(days[focus.c] + "T00:00:00").getDay();
            const out: [number, number, Value][] = [];
            for (let r = box.r0; r <= box.r1; r++)
              days.forEach((d, c) => {
                const x = new Date(d + "T00:00:00");
                if (x.getDay() === w && (!nth || Math.ceil(x.getDate() / 7) === nth)) out.push([r, c, { off: true }]);
              });
            set(out);
            setEditor(null);
            grid.current?.focus({ preventScroll: true });
          }}
          onClose={() => { setEditor(null); grid.current?.focus({ preventScroll: true }); }}
        />
      )}
      <ReasonDialog open={asking} title="Clear rostered days" confirm={`Save ${dirty} change${dirty === 1 ? "" : "s"}`} busy={save.busy} error={save.error}
        onClose={() => setAsking(false)} onConfirm={(reason) => commit(reason)}>
        <p className="muted">{clears.length} day{clears.length === 1 ? "" : "s"} go back to the employee&apos;s default shift. Say why.</p>
      </ReasonDialog>
      {dialog === "copy" && <CopyDialog branches={branches.options} departments={departments.options} onClose={() => setDialog(null)} onDone={done} />}
      {dialog === "rotation" && <RotationDialog rows={rows} shifts={shifts.options} onClose={() => setDialog(null)} onDone={done} />}
    </>
  );
}

type Opt = { value: string; label: string };

/** Dropdown view: one shift (or weekly off) per employee for the whole range; weekly offs can be kept.
 *  Column filters and search narrow the list; tick employees (or all shown) to set them in one go. */
/** No end date: a dated change of each employee's default shift (or shift per weekday) from `from`, one call each. */
async function defaults(rows: Row[] | undefined, changes: [string, Record<string, unknown>][], from: string, reason: string) {
  const total = { applied: 0, unchanged: 0, failed: [] as { employee_id: string; work_date: string; code: string; message: string }[] };
  for (const [id, body] of changes) {
    const r = rows?.find((x) => x.employee.id === id);
    try {
      await api(`/attendance/employees/${id}/shifts`, { method: "PUT", body: { effective_from: from, reason, ...body }, version: r?.employee.version });
      total.applied += 1;
    } catch (e: any) {
      if (e?.code === "no_change") total.unchanged += 1;
      else total.failed.push({ employee_id: id, work_date: from, code: e?.code ?? "failed", message: `${r?.employee.full_name ?? ""}: ${e?.detail ?? e?.message ?? "not saved"}` });
    }
  }
  return total;
}

const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Week pattern: a shift for each weekday per employee. With an end date it rosters those days; without one it
 *  becomes the employee's shift per weekday from the start date (an empty day uses the default shift). */
function WeekPattern({ rows, from, to, shifts, manage, pastOk, onDone }: {
  rows?: Row[]; from: string; to: string; shifts: ShiftItem[]; manage: boolean; pastOk: boolean; onDone: (o: any) => void;
}) {
  const [pick, setPick] = useState<Record<string, string[]>>({});
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<string[]>(Array(7).fill(""));
  const [keepOffs, setKeepOffs] = useState(true);
  const shown = useRef<Row[]>([]);
  const act = useAction();
  const code = (id?: string | null) => shifts.find((s) => s.id === id)?.code ?? "";
  const opts = (def?: string | null) => [
    { value: "default", label: def ? `Default (${code(def)})` : "Default shift" },
    ...shifts.map((s) => ({ value: s.id, label: `${s.code}${s.current ? ` · ${hhmm(s.current.start_time)}–${hhmm(s.current.end_time)}` : ""}` })),
  ];
  const now = (r: Row) => pick[r.employee.id] ?? (r.employee.weekday_shift_ids ?? Array(7).fill(null)).map((x) => x ?? "");
  const setDay = (r: Row, i: number, v: string) => setPick((p) => { const w = [...now(r)]; w[i] = v === "default" ? "" : v; return { ...p, [r.employee.id]: w }; });
  const changed = Object.keys(pick);
  const allShown = shown.current.length > 0 && shown.current.every((r) => sel.has(r.employee.id));
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const setSelected = () => {
    setPick((p) => ({ ...p, ...Object.fromEntries([...sel].map((id) => [id, [...bulk]])) }));
    setSel(new Set());
  };
  const apply = () =>
    act.run(async () => {
      if (!to) return defaults(rows, changed.map((id) => [id, { weekday_shift_ids: pick[id].map((v) => v || null) }]), from, "Shift per weekday from the roster");
      const entries = changed.flatMap((employee_id) => {
        const r = rows?.find((x) => x.employee.id === employee_id);
        return dates(from, to).flatMap((d) => {
          const v = pick[employee_id][(new Date(d + "T00:00:00").getDay() + 6) % 7];
          if (!v || (keepOffs && r?.entries[d]?.is_weekly_off) || (!pastOk && d < today())) return [];
          return [{ employee_id, work_date: d, shift_id: v, is_weekly_off: false }];
        });
      });
      const total = { applied: 0, unchanged: 0, failed: [] as any[] };
      for (let i = 0; i < entries.length; i += 2000) {
        const r = await api<any>("/attendance/roster", { method: "PUT", body: { entries: entries.slice(i, i + 2000) } });
        total.applied += r.applied ?? 0; total.unchanged += r.unchanged ?? 0; total.failed.push(...(r.failed ?? []));
      }
      return total;
    }).then((r) => { if (r) { setPick({}); onDone(r); } });
  return (
    <Card pad={false} title={to ? `Week pattern, ${fmtDay(from)} to ${fmtDay(to, true)}` : `Week pattern from ${fmtDay(from, true)} (no end date)`}
      actions={manage && (
        <span className="row">
          {to && <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={keepOffs} onChange={(e) => setKeepOffs(e.target.checked)} /> Keep weekly offs</label>}
          <Button icon="undo" disabled={!changed.length} onClick={() => setPick({})}>Discard</Button>
          <Button kind="main" icon="save" disabled={!changed.length || act.busy} onClick={apply}>{act.busy ? "Saving…" : `Apply to ${changed.length} employee${changed.length === 1 ? "" : "s"}`}</Button>
        </span>
      )}>
      <ErrorBox error={act.error} />
      <p className="muted small" style={{ padding: "10px 16px 0", margin: 0 }}>
        Pick a shift for each day of the week, for people whose shift changes by the day.{" "}
        {to ? "Each day from the start to the end date is rostered with that weekday's shift; a day left on Default is not changed."
          : "No end date: the pattern becomes each person's shift from the start date onwards, until it is changed. A day left on Default uses their default shift. Days already rostered keep their roster."}
      </p>
      {manage && sel.size > 0 && (
        <div className="row" style={{ padding: "10px 16px", gap: 8, borderBottom: "1px solid var(--border)", flexWrap: "wrap" }}>
          <b className="small">{sel.size} selected</b>
          {WEEK.map((w, i) => (
            <div key={w} style={{ width: 130 }} title={w}>
              <Select value={bulk[i] || "default"} onChange={(v) => setBulk((b) => { const n = [...b]; n[i] = v === "default" ? "" : v; return n; })} options={opts().map((o) => (o.value === "default" ? { ...o, label: `${w}: Default` } : { ...o, label: `${w}: ${o.label}` }))} />
            </div>
          ))}
          <Button kind="main" onClick={setSelected}>Set for selected</Button>
          <Button kind="link" onClick={() => setSel(new Set())}>Clear selection</Button>
        </div>
      )}
      <Table
        rows={rows}
        shownRef={shown}
        name="Week pattern"
        empty="No employees match."
        cols={[
          ...(manage ? [{
            h: <input type="checkbox" aria-label="Select all shown" checked={allShown} onChange={() => setSel(allShown ? new Set() : new Set(shown.current.map((r) => r.employee.id)))} />,
            tight: true,
            c: (r: Row) => <input type="checkbox" aria-label={`Select ${r.employee.full_name}`} checked={sel.has(r.employee.id)} onChange={() => toggle(r.employee.id)} />,
          }] : []),
          { h: "Employee", c: (r: Row) => <span><b>{r.employee.full_name}</b><br /><span className="muted small">{r.employee.employee_code}</span></span> },
          ...WEEK.map((w, i) => ({
            h: w,
            w: "130px",
            c: (r: Row) => {
              const v = now(r)[i];
              const edited = pick[r.employee.id] && v !== ((r.employee.weekday_shift_ids ?? [])[i] ?? "");
              return manage ? (
                <div className={edited ? "wk-edited" : undefined}>
                  <Select value={v || "default"} onChange={(x) => setDay(r, i, x)} options={opts(r.employee.default_shift_id)} />
                </div>
              ) : <span className="small">{code(v || r.employee.default_shift_id) || "–"}</span>;
            },
          })),
        ]}
      />
    </Card>
  );
}

function RangeList({ rows, days, openEnded, shifts, manage, pastOk, label, onDone }: {
  rows?: Row[]; days: string[]; openEnded: boolean; shifts: ShiftItem[]; manage: boolean; pastOk: boolean; label: (id: string) => string; onDone: (o: any) => void;
}) {
  const [pick, setPick] = useState<Record<string, string>>({});
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState("");
  const [keepOffs, setKeepOffs] = useState(true);
  const shown = useRef<Row[]>([]);
  const act = useAction();
  // With no end date the choice becomes the employee's default shift from the start date, so "Week off" isn't offered.
  const options = [...shifts.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}${s.current ? ` (${hhmm(s.current.start_time)}–${hhmm(s.current.end_time)})` : ""}` })),
    ...(openEnded ? [] : [{ value: "off", label: "Week off" }])];
  const optLabel = (v: string) => options.find((o) => o.value === v)?.label ?? "";
  const summary = (r: Row) => {
    const n: Record<string, number> = {};
    for (const d of days) {
      const e = r.entries[d];
      const k = !e ? "Not rostered" : e.is_weekly_off ? "Week off" : e.holiday && !e.shift_id ? e.holiday.name : e.shift_id ? label(e.shift_id).split(" ")[0] + (e.source === "default" ? " (default)" : "") : "Not rostered";
      n[k] = (n[k] ?? 0) + 1;
    }
    return Object.entries(n).map(([k, c]) => `${k} × ${c}`).join(", ");
  };
  const picked = Object.entries(pick).filter(([, v]) => v);
  const allShown = shown.current.length > 0 && shown.current.every((r) => sel.has(r.employee.id));
  const toggleAll = () => setSel(allShown ? new Set() : new Set(shown.current.map((r) => r.employee.id)));
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const setSelected = () => {
    setPick((p) => ({ ...p, ...Object.fromEntries([...sel].map((id) => [id, bulk])) }));
    setSel(new Set());
  };
  const apply = () =>
    act.run(async () => {
      if (openEnded) return defaults(rows, picked.map(([id, v]) => [id, { default_shift_id: v }]), days[0], "New default shift from the roster");
      const entries = picked.flatMap(([employee_id, v]) => {
        const r = rows?.find((x) => x.employee.id === employee_id);
        return days
          .filter((d) => !(keepOffs && v !== "off" && r?.entries[d]?.is_weekly_off) && (pastOk || d >= today()))
          .map((work_date) => ({ employee_id, work_date, shift_id: v === "off" ? null : v, is_weekly_off: v === "off" }));
      });
      const total = { applied: 0, unchanged: 0, failed: [] as any[] };
      for (let i = 0; i < entries.length; i += 2000) {
        const r = await api<any>("/attendance/roster", { method: "PUT", body: { entries: entries.slice(i, i + 2000) } });
        total.applied += r.applied ?? 0; total.unchanged += r.unchanged ?? 0; total.failed.push(...(r.failed ?? []));
      }
      return total;
    }).then((r) => {
      if (!r) return;
      setPick({});
      onDone(r);
    });
  return (
    <Card pad={false} title={openEnded ? `New default shift from ${fmtDay(days[0], true)} (no end date)` : `${days.length} days: ${days[0]} to ${days[days.length - 1]}`}
      actions={manage && (
        <span className="row">
          {!openEnded && <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={keepOffs} onChange={(e) => setKeepOffs(e.target.checked)} /> Keep weekly offs</label>}
          <Button icon="undo" disabled={!picked.length} onClick={() => setPick({})}>Discard</Button>
          <Button kind="main" icon="save" disabled={!picked.length || act.busy} onClick={apply}>{act.busy ? "Saving…" : `Apply to ${picked.length} employee${picked.length === 1 ? "" : "s"}`}</Button>
        </span>
      )}>
      <ErrorBox error={act.error} />
      {openEnded && (
        <p className="muted small" style={{ padding: "10px 16px 0" }}>
          No end date: the shift you choose becomes each person&apos;s default shift from {fmtDay(days[0], true)} onwards. Days already rostered keep their roster.
        </p>
      )}
      {manage && sel.size > 0 && (
        <div className="row" style={{ padding: "10px 16px", gap: 10, borderBottom: "1px solid var(--border)" }}>
          <b className="small">{sel.size} selected</b>
          <div style={{ minWidth: 300 }}><Select value={bulk} onChange={setBulk} options={options} placeholder="Choose a shift…" /></div>
          <Button kind="main" disabled={!bulk} onClick={setSelected}>Set for selected</Button>
          <Button kind="link" onClick={() => setSel(new Set())}>Clear selection</Button>
        </div>
      )}
      <Table
        rows={rows}
        shownRef={shown}
        name="Roster"
        empty="No employees match."
        cols={[
          ...(manage ? [{
            h: <input type="checkbox" aria-label="Select all shown" checked={allShown} onChange={toggleAll} />,
            tight: true,
            c: (r: Row) => <input type="checkbox" aria-label={`Select ${r.employee.full_name}`} checked={sel.has(r.employee.id)} onChange={() => toggle(r.employee.id)} />,
          }] : []),
          { h: "Employee", c: (r: Row) => <b>{r.employee.full_name}</b> },
          { h: "Code", c: (r: Row) => <span className="muted small">{r.employee.employee_code}</span> },
          { h: "In this range now", c: (r: Row) => <span className="small">{summary(r)}</span> },
          ...(manage ? [
            { h: "Set to", c: (r: Row) => (pick[r.employee.id] ? optLabel(pick[r.employee.id]).split(" (")[0] : "No change") },
            { h: "", w: "320px", c: (r: Row) => <Select value={pick[r.employee.id] ?? ""} onChange={(v) => setPick({ ...pick, [r.employee.id]: v })} options={options} placeholder="No change" /> },
          ] : []),
        ]}
      />
    </Card>
  );
}

/** Double-click pop-up: pick one shift (or weekly off) for the selected cells, or weekly offs on this weekday. */
function CellEditor({ at, title, day, count, value, shifts, weekday, onAssign, onWeekOff, onClose }: {
  at: DOMRect; title: string; day: string; count: number; value: Value; weekday: string;
  shifts: { id: string; code: string; name: string; time: string; tint: string }[];
  onAssign: (v: Value) => void; onWeekOff: (nth: number) => void; onClose: () => void;
}) {
  const [pick, setPick] = useState<string>(value ? ("off" in value ? "off" : value.shift_id) : "");
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [onClose]);
  const k = q.trim().toLowerCase();
  const shown = k ? shifts.filter((s) => `${s.code} ${s.name} ${s.time}`.toLowerCase().includes(k)) : shifts;
  // Below the cell when it fits, else above; kept inside the window.
  const W = 360, H = 470;
  const left = Math.max(8, Math.min(at.left, window.innerWidth - W - 8));
  const top = at.bottom + H + 8 < window.innerHeight ? at.bottom + 6 : Math.max(8, at.top - H - 6);
  const go = () => onAssign(pick === "off" ? { off: true } : pick ? { shift_id: pick } : null);
  return (
    <Float>
    <div ref={ref} className="card xl-editor" style={{ left, top, width: W }} role="dialog" aria-label="Assign shift">
      <div className="xl-ed-head">
        <div>
          <b>{title}</b> <span className="muted">| {day}</span>
          <div className="muted small">Assign or replace shift</div>
        </div>
        <span className="pill">{count} cell{count === 1 ? "" : "s"}</span>
      </div>
      {shifts.length > 6 && (
        <div className="dd-search" style={{ margin: "8px 12px 0" }}>
          <Icon name="search" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search shifts" aria-label="Search shifts" />
        </div>
      )}
      <div className="xl-ed-list" role="radiogroup">
        {shown.map((s) => (
          <label key={s.id} className={`xl-ed-opt${pick === s.id ? " on" : ""}`}>
            <input type="radio" name="xl-shift" checked={pick === s.id} onChange={() => setPick(s.id)} onDoubleClick={go} />
            <span className="xl-swatch" style={{ background: s.tint }} />
            <span><b>{s.code}</b> {s.name !== s.code && <span className="muted">· {s.name}</span>}<br /><small className="muted">{s.time || "Times not set"}</small></span>
          </label>
        ))}
        <label className={`xl-ed-opt${pick === "off" ? " on" : ""}`}>
          <input type="radio" name="xl-shift" checked={pick === "off"} onChange={() => setPick("off")} />
          <span className="xl-swatch off" />
          <span><b>Week off</b><br /><small className="muted">No work this day</small></span>
        </label>
        {!shown.length && <span className="muted small" style={{ padding: 12 }}>No shifts match.</span>}
      </div>
      <div className="xl-ed-off">
        <span className="small"><b>Week off every {weekday}</b> <span className="muted">in this period</span></span>
        <div className="row" style={{ gap: 6, marginTop: 8 }}>
          {["All", "1st", "2nd", "3rd", "4th", "5th"].map((l, i) => (
            <button key={l} type="button" className="xl-nth" onClick={() => onWeekOff(i)}>{l}</button>
          ))}
        </div>
      </div>
      <div className="xl-ed-foot">
        <button type="button" className="btn link" onClick={() => onAssign(null)}>Clear</button>
        <span className="row" style={{ gap: 8 }}>
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="main" disabled={!pick} onClick={go}>Assign</Button>
        </span>
      </div>
    </div>
    </Float>
  );
}

function CopyDialog({ branches, departments, onClose, onDone }: { branches: Opt[]; departments: Opt[]; onClose: () => void; onDone: (o: any) => void }) {
  const [f, setF] = useState({ from: addDays(today(), -7), to: addDays(today(), -1), to_start: today(), branch_id: "", department_id: "" });
  const act = useAction();
  const save = () => act.run(() => api("/attendance/roster/copy", { body: { ...f, branch_id: f.branch_id || null, department_id: f.department_id || null } })).then((r) => r && onDone(r));
  return (
    <Modal open title="Copy roster forward" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="main" disabled={act.busy} onClick={save}>Copy</Button></>}>
      <div className="grid2">
        <Field label="Copy from" name="from" error={act.error}><DateInput value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
        <Field label="Copy to" name="to" error={act.error}><DateInput value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
        <Field label="Paste starting" name="to_start" error={act.error}><DateInput value={f.to_start} onChange={(e) => setF({ ...f, to_start: e.target.value })} /></Field>
        <Field label="Branch"><Select value={f.branch_id} onChange={(v) => setF({ ...f, branch_id: v })} options={branches} placeholder="All in scope" /></Field>
        <Field label="Department"><Select value={f.department_id} onChange={(v) => setF({ ...f, department_id: v })} options={departments} placeholder="All" /></Field>
      </div>
      <ErrorBox error={act.error} fields={["from", "to", "to_start"]} />
    </Modal>
  );
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function RotationDialog({ rows, shifts, onClose, onDone }: { rows: Row[]; shifts: Opt[]; onClose: () => void; onDone: (o: any) => void }) {
  const [ids, setIds] = useState<string[]>([]);
  const [start, setStart] = useState(today());
  const [weeks, setWeeks] = useState(4);
  const [pattern, setPattern] = useState<string[]>([""]);
  const [offs, setOffs] = useState<number[]>([7]);
  const act = useAction();
  const save = () => act.run(() => api("/attendance/roster/rotation", { body: { employee_ids: ids, start, weeks, pattern: pattern.filter(Boolean), weekly_off_days: offs } })).then((r) => r && onDone(r));
  const toggle = <T,>(xs: T[], x: T) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);
  return (
    <Modal open wide title="Rotation" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="main" disabled={act.busy} onClick={save}>Apply</Button></>}>
      <div className="grid2 form-section">
        <Field label="Start" name="start" error={act.error}><DateInput value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label="Weeks (1–26)" name="weeks" error={act.error}><input type="number" min={1} max={26} value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} /></Field>
        <Field label="Weekly off days" name="weekly_off_days" error={act.error} wide>
          <span className="row">
            {WEEKDAYS.map((w, i) => (
              <label key={w} className="check"><input type="checkbox" checked={offs.includes(i + 1)} onChange={() => setOffs(toggle(offs, i + 1))} /> {w}</label>
            ))}
          </span>
        </Field>
        <Field label="Pattern (one slot per week, repeats)" name="pattern" error={act.error} wide>
          <div className="stack" style={{ gap: 8 }}>
            {pattern.map((p, i) => (
              <div className="row" key={i}>
                <span className="muted small">Week {i + 1}</span>
                <Select value={p} onChange={(v) => setPattern(pattern.map((x, j) => (j === i ? v : x)))} options={[{ value: "weekly_off", label: "Weekly off" }, ...shifts]} placeholder="Choose…" style={{ width: 260 }} />
                {pattern.length > 1 && <Button kind="link" onClick={() => setPattern(pattern.filter((_, j) => j !== i))}>Remove</Button>}
              </div>
            ))}
            <Button kind="link" onClick={() => setPattern([...pattern, ""])}>Add slot</Button>
          </div>
        </Field>
      </div>
      <Field label="Employees (from the grid)" name="employee_ids" error={act.error}>
        <div className="grid2">
          {rows.map((r) => (
            <label key={r.employee.id} className="check"><input type="checkbox" checked={ids.includes(r.employee.id)} onChange={() => setIds(toggle(ids, r.employee.id))} /> {r.employee.employee_code} · {r.employee.full_name}</label>
          ))}
        </div>
      </Field>
      <ErrorBox error={act.error} fields={["start", "weeks", "weekly_off_days", "pattern", "employee_ids"]} />
    </Modal>
  );
}


/** The Employee column's filter menu: pick which field to filter by (each opens the Excel-style value list). */
function EmpFilterMenu({ at, fields, onPick, onClose }: { at: DOMRect; fields: { label: string; n: number }[]; onPick: (label: string) => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => !box.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [onClose]);
  return (
    <Float>
    <div ref={box} className="col-filter card xl-fmenu" style={{ left: Math.max(8, at.left - 8), top: at.bottom + 4 }} role="menu">
      <span className="muted small">Filter by</span>
      {fields.map((f) => (
        <button key={f.label} type="button" role="menuitem" onClick={() => onPick(f.label)}>
          {f.label}
          {f.n > 0 ? <b className="xl-fcount">{f.n}</b> : <Icon name="chevron_right" />}
        </button>
      ))}
    </div>
    </Float>
  );
}
