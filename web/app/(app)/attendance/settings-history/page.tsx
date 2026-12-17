"use client";
import { useState } from "react";
import { Button, Card, ErrorBox, PageHead, Table, TabTools } from "@/components/ui";
import { DateRange } from "@/components/DateRange";
import { today, useApi, useCan } from "@/lib/hooks";
import { addDays } from "../_shared";
import { label, show } from "../reports/_format";

/** Policy set versions and assignments over time (report r26), under Attendance settings. */
export default function SettingsHistory() {
  const can = useCan();
  const [[from, to], setPeriod] = useState<[string, string]>(() => [addDays(today(), -29), today()]);
  const [draft, setDraft] = useState<[string, string]>([from, to]);
  const rep = useApi<{ columns: string[]; rows: Record<string, unknown>[] }>("/attendance/reports/r26", { from, to });
  const cols = (rep.data?.columns ?? []).map((c) => ({ h: label(c), c: (r: Record<string, unknown>) => show(c, r[c]) }));
  return (
    <>
      <PageHead title="Settings history" />
      <div className="stack">
        <p className="muted small" style={{ margin: 0 }}>Policy set versions and assignments over time: what changed, from when, who asked and who approved.</p>
        <TabTools>
          <DateRange from={draft[0]} to={draft[1]} max={today()} onChange={(a, b) => setDraft([a, b])} />
          <Button kind="main" icon="check" disabled={rep.loading} onClick={() => (draft[0] === from && draft[1] === to ? rep.reload() : setPeriod(draft))}>Submit</Button>
        </TabTools>
        <ErrorBox error={rep.error} />
        <Card pad={false}>
          <Table rows={rep.error ? [] : rep.data?.rows} empty="No changes in this range." cols={cols} name={`Settings history ${from} to ${to}`} exports={can("report.export")} fit />
        </Card>
      </div>
    </>
  );
}
