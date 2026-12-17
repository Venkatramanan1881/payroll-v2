"use client";
import Link from "next/link";
import { ReactNode, useState } from "react";
import { Button, Card, ErrorBox, FilePick, fmtDate, fmtTime, Pill, Table } from "@/components/ui";
import { api, download } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";

/** What the upload was read as: the layout recognised and a summary of what it held. */
type Check = { days: number; dates: string[]; merged: number; replaced: number; skipped: number; already_there: number; unknown_codes: number };
type Source = { format: string; label: string; punches?: number; employees?: number; from?: string; to?: string; header_row?: number; unmatched_branches?: string[]; check?: Check };
/** An employee-day in the file that clashes with what is already recorded; the uploader picks what to do. */
type Choice = "merge" | "replace" | "skip";
type Conflict = {
  id: string; employee: { id: string; employee_code: string; full_name: string }; date: string;
  file: string[]; existing: { time: string; source: string }[]; reasons: string[]; review: string | null; suggested: Choice;
};
const CHOICE: Record<Choice, string> = { merge: "Add the new punches", replace: "Use the file", skip: "Keep as is" };
const WHY: Record<string, string> = { different_punches: "Different punches", manual_entry: "Manual entry", hr_correction: "HR correction", reviewed: "Already reviewed" };
const SRC: Record<string, string> = { manual: "manual", import: "import", device: "device", app: "app", web: "web" };
type Import = { id: string; source?: Source | null; state: string; total_rows: number | null; applied_count: number | null; error_count: number | null; skipped_count: number; failure_reason: string | null; created_at: string; completed_at: string | null };

/** Upload and history for one kind of import: attendance (punches) or roster. `next` shows once a file is uploaded. */
export function ImportPanel({ kind, next }: { kind: "punch" | "roster"; next?: ReactNode }) {
  const base = `/attendance/${kind}-imports`;
  const list = useApi<{ items: Import[] }>(base);
  const act = useAction();
  const [file, setFile] = useState<File | null>(null);
  const [uploaded, setUploaded] = useState(false);
  const [read, setRead] = useState<Source | null>(null);
  // Days that clash with what is recorded, and the choice for each (starts at the suggestion).
  const [conflicts, setConflicts] = useState<Conflict[] | null>(null);
  const [choice, setChoice] = useState<Record<string, Choice>>({});
  const upload = (decisions?: Record<string, Choice>) => {
    const f = file;
    if (!f) return;
    const body = new FormData();
    body.append("file", f);
    if (decisions) body.append("decisions", JSON.stringify(decisions));
    act.run(() => api<{ state: string; source?: Source; conflicts?: Conflict[] }>(base, { body })).then((r) => {
      if (r?.state === "needs_decision") {
        setRead(r.source ?? null);
        setConflicts(r.conflicts ?? []);
        setChoice(Object.fromEntries((r.conflicts ?? []).map((c) => [c.id, c.suggested])));
        return;
      }
      if (r) {
        setConflicts(null);
        setFile(null);
        setRead(r.source ?? null);
        setUploaded(true);
        list.reload();
        // Punches apply in the background: show the result once it is in.
        setTimeout(list.reload, 4000);
      }
    });
  };
  const errors = (id: string) => act.run(() => api<{ url: string }>(`${base}/${id}/errors`)).then((r) => r && window.open(r.url, "_blank"));
  return (
    <div className="stack">
      <Card
        title={kind === "punch" ? "Upload attendance (.xlsx, .xls or .csv)" : "Upload roster (.xlsx or .csv)"}
        actions={kind === "roster" && <Button icon="download" onClick={() => act.run(() => download("/attendance/roster-imports/template", "roster-import-template.xlsx"))}>Template</Button>}
      >
        {kind === "punch" && (
          <p className="muted" style={{ marginTop: 0 }}>
            Upload the attendance file as your device or software exports it: the layout is recognised on its own. Read today:
            a <b>punch log</b> (one row per punch: employee code with the punch date and time, optional In/Out and branch),
            a <b>daily in / out report</b> (code, date, In and Out times, In 2 / Out 2 …), a <b>daily punches report</b> (all
            the day&apos;s times in one cell), a <b>monthly grid</b> (one column per day), the device&apos;s <b>Total Punches Report</b>,
            <b>eSSL</b>&apos;s daily attendance report (.xls, one block per employee), <b>Petpooja</b>&apos;s shift wise attendance, or this template. Dates are read day first (08/12/2026 = 8 Dec). Uploading the same punches again, in any layout, adds no duplicates.
            <br />Template columns: <code>external_id, punch_time, employee_code, enrolment_id, device_serial, direction, latitude, longitude, branch</code>. Punch time with offset; employee code, or enrolment id with device serial; branch = short code of where the punch was made (blank = the employee's master branch).
          </p>
        )}
        <div className="row">
          <FilePick file={file} onPick={(x) => { setFile(x); setConflicts(null); }} accept={kind === "punch" ? ".xlsx,.xls,.csv" : ".xlsx,.csv"} hint={kind === "punch" ? "Any attendance export: Excel (.xlsx / .xls) or CSV" : "Excel (.xlsx) or CSV file"} />
          <Button kind="main" icon="upload" disabled={act.busy || !file || !!conflicts} onClick={() => upload()}>Upload</Button>
          <Button icon="refresh" onClick={list.reload}>Refresh</Button>
        </div>
        <ErrorBox error={act.error} />
        {read && read.format !== "template" && (
          <div className="note">
            Read as <b>{read.label}</b>
            {read.punches != null && <> · {read.punches} punches for {read.employees} employees</>}
            {read.from && <> · {fmtDate(read.from)}{read.to && read.to !== read.from ? ` – ${fmtDate(read.to)}` : ""}</>}
            {!!read.unmatched_branches?.length && <> · no branch named {read.unmatched_branches.map((b) => `"${b}"`).join(", ")}: those punches count at the employee&apos;s own branch</>}
          </div>
        )}
        {read?.check && !conflicts && uploaded && (
          <div className="note">
            {read.check.already_there > 0 && <>{read.check.already_there} punches were already recorded and are not added again. </>}
            {read.check.merged + read.check.replaced + read.check.skipped > 0 && <>Days in conflict: {read.check.merged} added to, {read.check.replaced} replaced by the file, {read.check.skipped} kept as they were. </>}
            {read.check.unknown_codes > 0 && <>{read.check.unknown_codes} employee codes are not in the app (see the error file). </>}
            {read.check.dates.length > 0 && (
              <>Review: {read.check.dates.slice(0, 31).map((d, i) => <span key={d}>{i > 0 && " · "}<Link href={`/attendance/exceptions?date=${d}`}>{fmtDate(d)}</Link></span>)}</>
            )}
          </div>
        )}
        {conflicts && (
          <ConflictList items={conflicts} choice={choice} setChoice={setChoice} busy={act.busy}
            onCancel={() => setConflicts(null)} onImport={() => upload(choice)} />
        )}
        {uploaded && next && (
          <div className="note spread">
            <span>Uploaded. Punches are applied in a few seconds (see Recent imports); then review the day.</span>
            {next}
          </div>
        )}
      </Card>
      <ErrorBox error={list.error} />
      <Card title="Recent imports" pad={false}>
        <Table
          rows={list.data?.items}
          empty="No imports yet."
          cols={[
            { h: "Uploaded", c: (i) => fmtTime(i.created_at) },
            { h: "Read as", c: (i) => i.source?.label ?? "—" },
            { h: "State", c: (i) => <Pill value={i.state} /> },
            { h: "Rows", c: (i) => i.total_rows ?? "—", right: true },
            { h: "Applied", c: (i) => i.applied_count ?? "—", right: true },
            { h: "Skipped", c: (i) => i.skipped_count, right: true },
            { h: "Errors", c: (i) => i.error_count ?? "—", right: true },
            { h: "Note", c: (i) => i.failure_reason ?? "" },
            { h: "", right: true, c: (i) => !!i.error_count && <Button kind="link" onClick={() => errors(i.id)}>Error file</Button> },
          ]}
        />
      </Card>
    </div>
  );
}

/** The clashing days, one choice each (bulk buttons set them all), then the upload runs again with the choices. */
function ConflictList({ items, choice, setChoice, busy, onCancel, onImport }: {
  items: Conflict[]; choice: Record<string, Choice>; setChoice: (c: Record<string, Choice>) => void; busy: boolean; onCancel: () => void; onImport: () => void;
}) {
  const all = (c: Choice) => setChoice(Object.fromEntries(items.map((i) => [i.id, c])));
  const count = (c: Choice) => items.filter((i) => choice[i.id] === c).length;
  return (
    <div className="stack" style={{ marginTop: 12 }}>
      <div className="note warn">
        <b>{items.length} employee-day{items.length === 1 ? "" : "s"} in this file already {items.length === 1 ? "has" : "have"} different attendance.</b> Nothing is imported yet: choose what to do with each, then import.
      </div>
      <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
        <span className="muted small">Set all:</span>
        {(Object.keys(CHOICE) as Choice[]).map((c) => <Button key={c} onClick={() => all(c)}>{CHOICE[c]}</Button>)}
      </div>
      <Table
        rows={items}
        cols={[
          { h: "Employee", c: (i) => <><span className="code">{i.employee.employee_code}</span> {i.employee.full_name}</> },
          { h: "Date", c: (i) => fmtDate(i.date) },
          { h: "Recorded now", c: (i) => <span className="small">{i.existing.map((e) => `${e.time}${e.source !== "import" ? ` (${SRC[e.source] ?? e.source})` : ""}`).join(", ") || "—"}</span> },
          { h: "In the file", c: (i) => <span className="small">{i.file.join(", ")}</span> },
          { h: "Why", c: (i) => <span className="small">{i.reasons.map((r) => WHY[r] ?? r).join(", ")}{i.review ? ` (${i.review.replace(/_/g, " ")})` : ""}</span> },
          {
            h: "Do",
            c: (i) => (
              <div className="rv-radios" role="radiogroup" aria-label={`What to do for ${i.employee.full_name} on ${i.date}`}>
                {(Object.keys(CHOICE) as Choice[]).map((c) => (
                  <label key={c} className={`rv-radio${choice[i.id] === c ? " on" : ""}`}>
                    <input type="radio" name={`c-${i.id}`} checked={choice[i.id] === c} onChange={() => setChoice({ ...choice, [i.id]: c })} />
                    {CHOICE[c]}
                  </label>
                ))}
              </div>
            ),
          },
        ]}
      />
      <p className="muted small" style={{ margin: 0 }}>
        <b>Add the new punches</b>: keep what is recorded and add the file&apos;s other punches. <b>Use the file</b>: the day&apos;s other punches stop counting (device punches excluded, manual entries and HR corrections voided) and the file&apos;s are used.
        <b> Keep as is</b>: the file&apos;s punches for that day are not imported. Days without a clash are imported as usual.
      </p>
      <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
        <Button onClick={onCancel}>Cancel</Button>
        <Button kind="main" icon="check" disabled={busy} onClick={onImport}>
          {busy ? "Importing…" : `Import (${count("merge")} add, ${count("replace")} use file, ${count("skip")} keep)`}
        </Button>
      </div>
    </div>
  );
}
