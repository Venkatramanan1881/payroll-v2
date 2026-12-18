"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button, Card, ErrorBox, Field, fmtDate, fmtTime, Icon, mins, Modal, PageHead, Pill, Select, Table, TabTools, useDraft } from "@/components/ui";
import { today, useApi, useCan } from "@/lib/hooks";
import { ImportPanel } from "../_import";
import { addDays } from "../_shared";
import { Day, DayDetail } from "./DayDetail";
import { DateInput } from "@/components/DateTime";


/** Every calculated day. Opened from the daily review (?date=) on that one date. State: ok, to review or reviewed. */
export default function Days() {
  const date = useSearchParams().get("date");
  const [f, setF] = useState({ from: date ?? addDays(today(), -6), to: date ?? today(), state: "" });
  const [cursor, setCursor] = useState<string | undefined>();
  const list = useApi<{ items: Day[]; next_cursor: string | null }>("/attendance/days", { ...f, cursor });
  const [open, setOpen] = useState<Day | null>(null);
  const can = useCan();
  const [importing, setImporting] = useState(false);
  // Filters apply on Submit.
  const dr = useDraft(f, (v) => { setF(v); setCursor(undefined); });
  const set = (k: string) => (v: string) => dr.setDraft({ ...dr.draft, [k]: v });
  return (
    <>
      <PageHead title="Daily attendance">
        {can("attendance.punch.import") && <Button icon="upload_file" onClick={() => setImporting(true)}>Import</Button>}
      </PageHead>
      {importing && (
        <Modal open wide title="Import attendance" onClose={() => { setImporting(false); list.reload(); }}>
          <ImportPanel kind="punch" next={<Link className="btn main" href="/attendance/exceptions"><Icon name="fact_check" /> Review attendance</Link>} />
        </Modal>
      )}
      <TabTools>
        <Field label="From"><DateInput value={dr.draft.from} onChange={(e) => set("from")(e.target.value)} /></Field>
        <Field label="To"><DateInput value={dr.draft.to} onChange={(e) => set("to")(e.target.value)} /></Field>
        <Field label="State">
          <Select value={dr.draft.state} onChange={set("state")} placeholder="Any"
            options={[{ value: "ok", label: "OK" }, { value: "to_review", label: "Yet to review" }, { value: "reviewed", label: "Reviewed" }]} />
        </Field>
        {dr.submit}
      </TabTools>
      <ErrorBox error={list.error} />
      <Card pad={false}>
        <Table
          rows={list.data?.items}
          onRow={setOpen}
          empty="No calculated days in this range."
          cols={[
            { h: "Date", c: (d) => fmtDate(d.work_date) },
            { h: "Employee", c: (d) => <><span className="code">{d.employee.employee_code}</span> {d.employee.full_name}</> },
            { h: "Branch", c: (d) => d.branch?.short_code },
            { h: "Shift", c: (d) => (d.shift?.code ? `${d.shift.code} ${d.shift.start}–${d.shift.end}` : "—") },
            { h: "Status", c: (d) => <Pill value={d.status} /> },
            { h: "In", c: (d) => fmtTime(d.first_in) },
            { h: "Out", c: (d) => fmtTime(d.last_out) },
            { h: "Net", c: (d) => mins(d.net_minutes), right: true },
            { h: "Late", c: (d) => (d.late_minutes ? `${d.late_minutes}m` : "—"), right: true },
            { h: "Early", c: (d) => (d.early_minutes ? `${d.early_minutes}m` : "—"), right: true },
            { h: "Flags", c: (d) => d.flags.map((x) => <Pill key={x} value={x} />) },
            { h: "State", c: (d) => <DayState d={d} /> },
          ]}
        />
      </Card>
      <div className="row" style={{ marginTop: 12 }}>
        {cursor && <Button onClick={() => setCursor(undefined)}>First page</Button>}
        {list.data?.next_cursor && <Button onClick={() => setCursor(list.data!.next_cursor!)}>Next 200</Button>}
      </div>
      {open && <DayDetail employee={open.employee} date={open.work_date} onClose={() => setOpen(null)} onChanged={list.reload} />}
    </>
  );
}

/** A day's state: reviewed days show only the outcome; days still to review say so, with what the system marked
 *  them as meanwhile (a permission or half day for late / early, uninformed leave for an absence). */
function DayState({ d }: { d: Day }) {
  if (d.review) return <Pill value={d.review.outcome} />;
  if (d.state !== "to_review") return <Pill value={d.state} />;
  const auto = d.suggested && d.suggested !== "accepted" ? d.suggested : null;
  return (
    <span className="day-state">
      <Pill value="yet_to_review" />
      {auto && (
        <span className="auto-mark" title="Marked by the system. Confirm or change it in Daily review.">
          <Pill value={auto} /> <span className="muted small">auto</span>
        </span>
      )}
    </span>
  );
}
