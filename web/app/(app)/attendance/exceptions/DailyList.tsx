"use client";
/**
 * Daily attendance list: the day's exceptions as the "DD.MM.YYYY ATTENDANCE" list sent round on WhatsApp,
 * grouped Branch -> Department -> status -> names. It follows the review choices on screen (before Submit too):
 * an absentee marked Present or a late / early day given a Permission drops out, Informed / Uninformed leave go to their groups. Copy as text, PDF or Excel.
 */
import { useEffect, useMemo, useState } from "react";
import { Button, Card } from "@/components/ui";
import { useApi } from "@/lib/hooks";
import { downloadXlsx } from "@/lib/xlsx";

/** The fields of a Daily review row this list reads. */
export type ListItem = {
  employee: { id: string; employee_code: string; full_name: string };
  employee_id: string; work_date: string; kind: "absent" | "late_early" | "punch";
  branch: { id: string; name: string; short_code: string }; department: string | null;
  shift: { code?: string; start?: string; end?: string } | null;
  first_in: string | null; last_out: string | null;
  late_minutes: number; early_minutes: number; late_mark: boolean; early_mark: boolean; flags: string[];
};

export const CATS = {
  uninformed: "Uninformed Leave",
  informed: "Informed Leave",
  late: "Late Check In",
  early: "Early Check Out",
  both: "Late Check In & Early Check Out",
  missed: "Missed Punch",
  irregular: "Irregular Punch",
} as const;
export type Cat = keyof typeof CATS;
const ORDER = Object.keys(CATS) as Cat[];

/** Which group a row goes in, given its review outcome; null = not listed (present, accepted, half day…). */
export function catOf(i: ListItem, outcome: string): Cat | null {
  if (outcome === "informed_leave") return "informed";
  if (outcome === "uninformed_leave") return "uninformed";
  // A permission covers the late check-in or early check-out: not listed.
  if (outcome === "permission") return null;
  if (i.kind === "absent" || outcome === "present") return null; // marked present
  if (i.flags.includes("missed_punch")) return "missed";
  // A flagged punch issue (more punches than breaks, a long break…) is listed to be followed up.
  if (outcome === "flagged") return "irregular";
  const late = i.late_minutes > 0 || i.late_mark;
  const early = i.early_minutes > 0 || i.early_mark;
  return late && early ? "both" : late ? "late" : early ? "early" : null;
}

type Entry = { item: ListItem; cat: Cat };
type Tree = { branch: string; departments: { department: string; groups: { cat: Cat; entries: ListItem[] }[] }[] }[];

const cmp = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });

function buildTree(entries: Entry[]): Tree {
  const map = new Map<string, Map<string, Entry[]>>();
  for (const e of entries) {
    const b = e.item.branch.name;
    const d = e.item.department || "No Department";
    if (!map.has(b)) map.set(b, new Map());
    const dm = map.get(b)!;
    if (!dm.has(d)) dm.set(d, []);
    dm.get(d)!.push(e);
  }
  return [...map.keys()].sort(cmp).map((branch) => ({
    branch,
    departments: [...map.get(branch)!.entries()].sort(([a], [b]) => cmp(a, b)).map(([department, list]) => ({
      department,
      groups: ORDER.map((cat) => ({
        cat,
        entries: list.filter((e) => e.cat === cat).map((e) => e.item).sort((x, y) => cmp(x.employee.full_name, y.employee.full_name)),
      })).filter((g) => g.entries.length),
    })),
  }));
}

/** 0 -> "a", 26 -> "aa" */
const letter = (i: number): string => (i < 26 ? String.fromCharCode(97 + i) : letter(Math.floor(i / 26) - 1) + letter(i % 26));
/** "2026-12-17" -> "17.12.2026" */
const dotted = (d: string) => d.split("-").reverse().join(".");
const title = (d: string) => `${dotted(d)} ATTENDANCE`;
/** A punch as "09:05 am": from a timestamp (daily review) or an "HH:MM" local time (reports). */
const time = (t: string | null) => {
  if (!t) return "";
  const hm = /^(\d{2}):(\d{2})$/.exec(t);
  if (hm) { const h = Number(hm[1]); return `${String(h % 12 || 12).padStart(2, "0")}:${hm[2]} ${h < 12 ? "am" : "pm"}`; }
  return new Date(t).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true });
};
const dur = (m: number) => (m <= 0 ? "" : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60 ? `${m % 60}m` : ""}`.trim() : `${m}m`);

function toText(date: string, tree: Tree, showBranch: boolean) {
  const lines = [title(date)];
  for (const b of tree) {
    if (showBranch) lines.push("", `── ${b.branch.toUpperCase()} ──`);
    for (const d of b.departments) {
      lines.push("", d.department);
      d.groups.forEach((g, gi) => {
        lines.push(`${gi + 1}. ${CATS[g.cat]}`);
        g.entries.forEach((e, ei) => lines.push(`   ${letter(ei)}. ${e.employee.full_name}`));
      });
    }
  }
  if (!tree.length) lines.push("", "No absentees or irregular attendance.");
  return lines.join("\n");
}

async function toPdf(date: string, tree: Tree, showBranch: boolean) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const [left, bottom] = [14, 282];
  let y = 18;
  const room = (h: number) => {
    if (y + h > bottom) { doc.addPage(); y = 16; }
  };
  doc.setFont("helvetica", "bold").setFontSize(15).setTextColor(20).text(title(date), left, y);
  y += 9;
  for (const b of tree) {
    if (showBranch) {
      room(14);
      doc.setFillColor(238, 238, 242).rect(left, y - 4.6, 182, 7, "F");
      doc.setFont("helvetica", "bold").setFontSize(10.5).setTextColor(30).text(b.branch.toUpperCase(), left + 2, y);
      y += 8;
    }
    for (const d of b.departments) {
      room(12);
      doc.setFont("helvetica", "bold").setFontSize(10.5).setTextColor(20).text(d.department, left, y);
      y += 5.5;
      d.groups.forEach((g, gi) => {
        room(10);
        doc.setFont("helvetica", "bold").setFontSize(9.5).setTextColor(60).text(`${gi + 1}. ${CATS[g.cat]}`, left + 4, y);
        y += 5;
        g.entries.forEach((e, ei) => {
          room(5);
          doc.setFont("helvetica", "normal").setFontSize(9.5).setTextColor(20).text(`${letter(ei)}. ${e.employee.full_name}`, left + 10, y);
          y += 4.8;
        });
      });
      y += 2.5;
    }
  }
  if (!tree.length) doc.setFont("helvetica", "normal").setFontSize(10).text("No absentees or irregular attendance.", left, y);
  const total = doc.getNumberOfPages();
  for (let i = 1; i <= total; i++) doc.setPage(i).setFontSize(7.5).setTextColor(120).text(`Page ${i} of ${total}`, 196, 290, { align: "right" });
  doc.save(`Attendance_${dotted(date)}.pdf`);
}

function toExcel(date: string, tree: Tree) {
  const rows: (string | number)[][] = [
    [title(date)],
    [],
    ["S.No", "Branch", "Department", "Code", "Employee", "Status", "Shift", "First in", "Last out", "Late by", "Early by"],
  ];
  let n = 0;
  for (const b of tree) for (const d of b.departments) for (const g of d.groups) for (const e of g.entries) {
    const shift = e.shift?.code ? `${e.shift.code}${e.shift.start ? ` (${e.shift.start}–${e.shift.end ?? ""})` : ""}` : "";
    rows.push([++n, b.branch, d.department, e.employee.employee_code, e.employee.full_name, CATS[g.cat], shift,
      time(e.first_in), time(e.last_out), dur(e.late_minutes), dur(e.early_minutes)]);
  }
  downloadXlsx(`Attendance_${dotted(date)}`, "Attendance", rows, { widths: [6, 22, 22, 12, 26, 30, 22, 11, 11, 9, 9], bold: [0, 2] });
}

/** `outcome` gives each row's current choice on the review screen (unsaved picks included). `version` changes after a save. */
export function DailyList({ date, branchId, outcome, version }: {
  date: string; branchId: string; outcome: (i: ListItem) => string; version: unknown;
}) {
  // Every exception of the day, reviewed ones included, whatever the screen above is showing.
  const all = useApi<{ items: ListItem[] }>("/attendance/review", { date, branch_id: branchId, show: "all" });
  const { reload } = all;
  useEffect(() => { reload(); }, [version, reload]);
  return (
    <AttendanceList date={date} items={all.data?.items} outcome={outcome}
      about="Follows the choices above, saved or not: absentees marked Present and late or early check-ins given a Permission are left out." />
  );
}

/** The day's list itself: status and branch ticks, a preview, and Copy as text, PDF and Excel. `items` undefined = loading. */
export function AttendanceList({ date, items, outcome, about, picker }: {
  date: string; items: ListItem[] | undefined; outcome: (i: ListItem) => string; about: string; picker?: React.ReactNode;
}) {
  const all = { data: items ? { items } : null };
  const [include, setInclude] = useState<ReadonlySet<Cat>>(new Set(ORDER));
  // Branches left out (new ones are in by default).
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [note, setNote] = useState("");

  const entries = useMemo(() => (all.data?.items ?? []).flatMap((item) => {
    const cat = catOf(item, outcome(item));
    return cat ? [{ item, cat }] : [];
  }), [all.data, outcome]);
  const counts = useMemo(() => {
    const c = Object.fromEntries(ORDER.map((k) => [k, 0])) as Record<Cat, number>;
    entries.filter((e) => !excluded.has(e.item.branch.name)).forEach((e) => c[e.cat]++);
    return c;
  }, [entries, excluded]);
  const branches = useMemo(() => {
    const m = new Map<string, number>();
    entries.forEach((e) => m.set(e.item.branch.name, (m.get(e.item.branch.name) ?? 0) + (include.has(e.cat) ? 1 : 0)));
    return [...m.entries()].sort(([a], [b]) => cmp(a, b));
  }, [entries, include]);
  const tree = useMemo(() => buildTree(entries.filter((e) => include.has(e.cat) && !excluded.has(e.item.branch.name))), [entries, include, excluded]);
  const showBranch = tree.length > 1 || branches.length > 1;

  const flash = (t: string) => { setNote(t); setTimeout(() => setNote(""), 2500); };
  const copy = async () => {
    const text = toText(date, tree, showBranch);
    // The clipboard API needs permission; the older way works where it is refused.
    const legacy = () => {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;opacity:0;top:0;left:0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    };
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      ok = legacy();
    }
    flash(ok ? "Copied. Paste it into WhatsApp." : "Couldn't copy. Select the text below and copy it.");
  };
  const toggle = <T,>(set: ReadonlySet<T>, v: T) => { const n = new Set(set); if (n.has(v)) n.delete(v); else n.add(v); return n; };
  const allCats = include.size === ORDER.length;
  const allBranches = branches.every(([b]) => !excluded.has(b));

  return (
    <Card
      title={<>Daily attendance list <span className="muted">· {dotted(date)}</span></>}
      actions={
        <div className="row">
          {picker}
          {note && <span className="muted small">{note}</span>}
          <Button kind="main" icon="content_copy" onClick={copy} disabled={!all.data}>Copy as text</Button>
          <Button icon="picture_as_pdf" onClick={() => toPdf(date, tree, showBranch)} disabled={!all.data}>PDF</Button>
          <Button icon="table_view" onClick={() => toExcel(date, tree)} disabled={!all.data}>Excel</Button>
        </div>
      }
    >
      <div className="stack">
        <p className="muted small">{about}</p>
        <div className="seg" role="group" aria-label="Statuses in the list">
          <label className={`seg-opt${allCats ? " on" : ""}`}>
            <input type="checkbox" checked={allCats} onChange={() => setInclude(allCats ? new Set() : new Set(ORDER))} /> All
          </label>
          {ORDER.map((c) => (
            <label key={c} className={`seg-opt${include.has(c) ? " on" : ""}`}>
              <input type="checkbox" checked={include.has(c)} onChange={() => setInclude(toggle(include, c))} />
              {CATS[c]} <span className="muted small">({counts[c]})</span>
            </label>
          ))}
        </div>
        {branches.length > 1 && (
          <div className="seg" role="group" aria-label="Branches in the list">
            <label className={`seg-opt${allBranches ? " on" : ""}`}>
              <input type="checkbox" checked={allBranches} onChange={() => setExcluded(allBranches ? new Set(branches.map(([b]) => b)) : new Set())} /> All branches
            </label>
            {branches.map(([b, n]) => (
              <label key={b} className={`seg-opt${!excluded.has(b) ? " on" : ""}`}>
                <input type="checkbox" checked={!excluded.has(b)} onChange={() => setExcluded(toggle(excluded, b))} />
                {b} <span className="muted small">({n})</span>
              </label>
            ))}
          </div>
        )}
        <div className="dl-preview">
          <h3>{title(date)}</h3>
          {!all.data ? <p className="muted">Loading…</p> : !tree.length ? (
            <p className="muted">{include.size === 0 || (branches.length > 0 && allBranches === false && branches.every(([b]) => excluded.has(b))) ? "Nothing selected. Tick at least one status and branch." : "No absentees or irregular attendance."}</p>
          ) : tree.map((b) => (
            <section key={b.branch}>
              {showBranch && <div className="dl-branch">{b.branch}</div>}
              {b.departments.map((d) => (
                <div key={d.department} className="dl-dept">
                  <b>{d.department}</b>
                  <ol>
                    {d.groups.map((g) => (
                      <li key={g.cat}>
                        <span className={`dl-cat ${g.cat}`}>{CATS[g.cat]}</span>
                        <ol type="a">{g.entries.map((e) => <li key={e.employee_id}>{e.employee.full_name}</li>)}</ol>
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </Card>
  );
}
