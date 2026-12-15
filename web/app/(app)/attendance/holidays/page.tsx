"use client";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { OptionalPicks } from "./OptionalPicks";
import { Button, Card, ErrorBox, Field, fmtDate, Modal, PageHead, Pill, ReasonDialog, Table, Tabs, TabTools, useDraft } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useApi, useCan } from "@/lib/hooks";
import { DateInput } from "@/components/DateTime";

type Place = { calendar_id: string; id: string; version: number };
type Day = { date: string; name: string; kind: string; places: Place[] };

// Holidays (US-AT-06): the year's holidays in one list. A holiday added here applies to every branch; behind it each
// year has a calendar, made on the first add (branch-specific calendars made before stay and get new holidays too).
// useSearchParams needs a Suspense boundary.
export default function HolidaysPage() {
  return <Suspense><Holidays /></Suspense>;
}

function Holidays() {
  const can = useCan();
  const manage = can("attendance.calendar.manage");
  // Optional holiday picks are a tab here, for those who approve them.
  const picks = can("attendance.optional_holiday.approve");
  const asked = useSearchParams().get("tab");
  const [tab, setTab] = useState<"holidays" | "picks">(picks && asked === "picks" ? "picks" : "holidays");
  const [year, setYear] = useState(String(new Date().getFullYear()));
  // Filters apply on Submit.
  const dr = useDraft(year, setYear);
  const list = useApi<{ items: Day[] }>("/attendance/holidays", { year });
  const act = useAction();
  const [edit, setEdit] = useState<{ old?: Day; date: string; name: string; optional: boolean } | null>(null);
  const [removing, setRemoving] = useState<Day | null>(null);

  const open = (d?: Day) => {
    act.setError(null);
    setEdit(d ? { old: d, date: d.date, name: d.name, optional: d.kind === "optional" } : { date: `${year}-01-01`, name: "", optional: false });
  };
  // A change keeps a festival a festival; a new holiday that is not optional counts as a holiday for everyone.
  const kindOf = (e: NonNullable<typeof edit>) => (e.optional ? "optional" : e.old && e.old.kind !== "optional" ? e.old.kind : "national");
  const save = () => {
    const e = edit!;
    const body = { date: e.date, name: e.name.trim(), kind: kindOf(e) };
    const run = e.old
      ? async () => {
          let last;
          for (const p of e.old!.places) last = await api(`/attendance/holiday-calendars/${p.calendar_id}/holidays/${p.id}`, { method: "PATCH", body, version: p.version });
          return last;
        }
      : () => api("/attendance/holidays", { body });
    act.run(run).then((r) => r && (setEdit(null), list.reload()));
  };
  const remove = (reason: string) =>
    act
      .run(async () => {
        let last;
        for (const p of removing!.places) last = await api(`/attendance/holiday-calendars/${p.calendar_id}/holidays/${p.id}/remove`, { body: { reason }, version: p.version });
        return last;
      })
      .then((r) => r && (setRemoving(null), list.reload()));

  return (
    <>
      <PageHead title="Holidays">
        {manage && tab === "holidays" && <Button kind="main" icon="add" onClick={() => open()}>Add holiday</Button>}
      </PageHead>
      <TabTools>
        {picks && <Tabs value={tab} onChange={setTab} tabs={[{ value: "holidays", label: "Holidays" }, { value: "picks", label: "Optional holiday picks" }]} />}
        {tab === "holidays" && (
          <>
            <Field label="Year"><input type="number" value={dr.draft} onChange={(e) => dr.setDraft(e.target.value)} /></Field>
            {dr.submit}
          </>
        )}
      </TabTools>
      {tab === "picks" ? (
        <OptionalPicks />
      ) : (
        <>
          <ErrorBox error={list.error ?? (edit || removing ? null : act.error)} />
          <Card pad={false}>
            <Table
              rows={list.data?.items}
              empty={`No holidays for ${year} yet.`}
              cols={[
                { h: "Date", c: (d) => fmtDate(d.date) },
                { h: "Day", c: (d) => new Date(d.date + "T00:00:00").toLocaleDateString("en-IN", { weekday: "long" }) },
                { h: "Holiday", c: (d) => d.name },
                { h: "Optional", c: (d) => (d.kind === "optional" ? <Pill value="optional" /> : "—") },
                {
                  h: "",
                  right: true,
                  c: (d) =>
                    manage && (
                      <span className="row" style={{ justifyContent: "flex-end" }}>
                        <Button kind="link" onClick={() => open(d)}>Edit</Button>
                        <Button kind="link" onClick={() => { act.setError(null); setRemoving(d); }}>Remove</Button>
                      </span>
                    ),
                },
              ]}
            />
          </Card>
          <p className="muted small">Optional holidays are worked unless an employee picks one and it is approved.</p>
        </>
      )}
      <Modal
        open={!!edit}
        title={edit?.old ? `Change ${edit.old.name}` : "Add holiday"}
        onClose={() => setEdit(null)}
        footer={<><Button onClick={() => setEdit(null)}>Cancel</Button><Button kind="main" disabled={act.busy} onClick={save}>Save</Button></>}
      >
        {edit && (
          <div className="grid2">
            <Field label="Date" name="date" error={act.error} required><DateInput value={edit.date} onChange={(e) => setEdit({ ...edit, date: e.target.value })} /></Field>
            <Field label="Holiday" name="name" error={act.error} required><input value={edit.name} placeholder="Such as Pongal" onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="Optional" name="kind" error={act.error} wide>
              <label className="row" style={{ gap: 8, alignItems: "center" }}>
                <input type="checkbox" checked={edit.optional} onChange={(e) => setEdit({ ...edit, optional: e.target.checked })} />
                <span>Optional holiday (employees pick it)</span>
              </label>
            </Field>
          </div>
        )}
        <ErrorBox error={act.error} fields={["date", "name", "kind"]} />
      </Modal>
      <ReasonDialog open={!!removing} title={`Remove ${removing?.name ?? ""}?`} busy={act.busy} error={act.error} onClose={() => setRemoving(null)} onConfirm={remove}>
        <p className="muted" style={{ marginTop: 0 }}>Attendance for {removing && fmtDate(removing.date)} is worked out again as a normal day.</p>
      </ReasonDialog>
    </>
  );
}
