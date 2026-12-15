"use client";
import { useEffect, useRef, useState } from "react";
import { Button, Card, ErrorBox, fmtTime, Icon, Loading, Modal, PageHead, Pill, useRowFilters } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";

type Branch = { id: string; name: string; short_code: string; work_date: string; state: "open" | "closed"; log: { kind: string; at: string; by: string | null }[] };

const HOLD_MS = 5000;

/** Press and hold for five seconds to confirm; letting go early cancels. Keyboard: hold Space or Enter. */
function HoldButton({ onDone, busy, children }: { onDone: () => void; busy: boolean; children: React.ReactNode }) {
  const [p, setP] = useState(0);
  const start = useRef<number | null>(null);
  const raf = useRef<number | null>(null);
  const stop = () => {
    start.current = null;
    if (raf.current) cancelAnimationFrame(raf.current);
    setP(0);
  };
  const tick = () => {
    if (start.current == null) return;
    const x = Math.min(1, (performance.now() - start.current) / HOLD_MS);
    setP(x);
    if (x >= 1) {
      start.current = null;
      onDone();
      return;
    }
    raf.current = requestAnimationFrame(tick);
  };
  const begin = () => {
    if (busy || start.current != null) return;
    start.current = performance.now();
    raf.current = requestAnimationFrame(tick);
  };
  useEffect(() => stop, []);
  const left = Math.ceil((1 - p) * (HOLD_MS / 1000));
  return (
    <button type="button" className="btn danger hold-btn" disabled={busy}
      onPointerDown={begin} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
      onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); begin(); } }}
      onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") stop(); }}
      onContextMenu={(e) => e.preventDefault()}>
      <span className="hold-fill" style={{ width: `${p * 100}%` }} />
      <span className="hold-txt">{busy ? "Closing…" : p > 0 ? `Keep holding… ${left}s` : children}</span>
    </button>
  );
}

/** Shop opened / Shop closed per branch. Closing checks out everyone still in and stops app and web check-ins. */
export default function Shop() {
  const list = useApi<{ items: Branch[] }>("/attendance/shop");
  const act = useAction();
  const [closing, setClosing] = useState<Branch | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const run = (b: Branch, kind: "close" | "open") =>
    act.run(() => api<{ recalculated: number }>(`/attendance/shop/${b.id}/${kind}`, { body: {} })).then((r) => {
      if (!r) return;
      setClosing(null);
      setDone(kind === "close" ? `${b.name} closed. ${r.recalculated} people's day recalculated; check-ins are stopped until it opens.` : `${b.name} opened. Check-ins are allowed again.`);
      list.reload();
    });
  const items = list.data?.items;
  const bf = useRowFilters(items ?? [], [
    { label: "Branch", get: (b) => b.name },
    { label: "State", get: (b) => (b.state === "open" ? "Open" : "Closed") },
  ]);
  return (
    <>
      <PageHead title="Shop open and close" sub="Close a branch for the day: everyone still checked in is checked out, and app and web check-ins stop until it opens again." />
      <ErrorBox error={list.error ?? (closing ? null : act.error)} />
      {done && <div className="note">{done}</div>}
      {!items ? (
        <Loading />
      ) : items.length === 0 ? (
        <Card><p className="muted">No branches you can open or close.</p></Card>
      ) : (
        <>
        {items.length > 1 && bf.bar}
        <div className="shop-grid">
          {bf.filtered.map((b) => (
            <Card key={b.id}>
              <div className="shop-head">
                <span className={`shop-dot ${b.state}`}><Icon name={b.state === "open" ? "storefront" : "store"} fill /></span>
                <div>
                  <b>{b.name}</b>
                  <div className="muted small">{b.short_code}</div>
                </div>
                <Pill value={b.state} />
              </div>
              {b.log.length > 0 && (
                <ul className="shop-log muted small">
                  {b.log.map((e, i) => <li key={i}>{e.kind === "closed" ? "Closed" : "Opened"} {fmtTime(e.at)}{e.by ? ` by ${e.by}` : ""}</li>)}
                </ul>
              )}
              <div className="row">
                {b.state === "open"
                  ? <Button kind="danger" icon="lock" onClick={() => { setDone(null); setClosing(b); }}>Shop closed</Button>
                  : <Button kind="main" icon="lock_open" disabled={act.busy} onClick={() => run(b, "open")}>Shop opened</Button>}
              </div>
            </Card>
          ))}
        </div>
        </>
      )}
      {closing && (
        <Modal center open title={`Close ${closing.name}?`} onClose={() => setClosing(null)}
          footer={<><Button onClick={() => setClosing(null)}>Cancel</Button><HoldButton busy={act.busy} onDone={() => run(closing, "close")}>Hold 5 seconds to close</HoldButton></>}>
          <p>Everyone still checked in at this branch will be checked out now, and app and web check-ins stop until the shop is opened again (or tomorrow).</p>
          <p className="muted small">Exempt staff (such as security) are not affected. Fingerprints after closing are kept but not counted.</p>
          <ErrorBox error={act.error} />
        </Modal>
      )}
    </>
  );
}
