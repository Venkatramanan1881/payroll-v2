"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button, Card, Code, ErrorBox, Icon, Modal, PageHead, Pill, Table } from "@/components/ui";
import { api, ApiError, cache } from "@/lib/api";
import { downloadXlsx } from "@/lib/xlsx";
import { printPinSlips } from "@/lib/pin-slips";
import { ALL_EMPLOYEES, EmployeeRow, loadAllEmployees } from "@/lib/employees";
import { useCan } from "@/lib/hooks";
import { named } from "./parts";

type Row = EmployeeRow;

/**
 * Employee master: every employee, loaded page by page (200 a page) so the column filters cover the whole list.
 * Add employee is the main button; status requests and bulk import sit under Actions. Ticking employees without
 * portal access offers Grant portal access for them all. Portal access needs an email (BR-EM-34): with Firebase each
 * one is emailed a sign-in link; otherwise a sheet of temporary PINs to print or save.
 */
export default function Employees() {
  const router = useRouter();
  const can = useCan();
  // The whole list is cached, so coming back shows it at once while it refreshes.
  const [rows, setRows] = useState<Row[] | null>(() => (cache.get(ALL_EMPLOYEES) as Row[] | undefined) ?? null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const all = await loadAllEmployees((rows, more) => {
          setMore(more);
          // Show the first page straight away; later pages fill in.
          if (more) setRows((old) => (old && old.length > rows.length ? old : rows));
        }, () => live);
        if (live) setRows(all);
      } catch (e) {
        if (!live) return;
        setError(e as ApiError);
        setRows((old) => old ?? []);
      }
    })();
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (!menu) return;
    const down = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    document.addEventListener("mousedown", down);
    return () => document.removeEventListener("mousedown", down);
  }, [menu]);

  const active = rows?.filter((r) => r.status !== "exited").length;

  // Bulk portal access: the same grant call per employee, a few at a time, so every server check still runs.
  const canGrant = can("employee.pin.issue");
  const eligible = (r: Row) => canGrant && r.status !== "exited" && r.portal_access !== "employee_portal";
  const [sel, setSel] = useState<Set<string>>(new Set());
  const shown = useRef<Row[]>([]);
  const shownOk = () => shown.current.filter(eligible);
  const allShown = shownOk().length > 0 && shownOk().every((r) => sel.has(r.id));
  const toggleAll = () => setSel(allShown ? new Set() : new Set(shownOk().map((r) => r.id)));
  const toggle = (id: string) => setSel((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const [ask, setAsk] = useState(false);
  type Issued = { r: Row; pin: string; expires_at: string };
  const [grant, setGrant] = useState<{ done: number; total: number; issued: Issued[]; emailed: Row[]; unsent: Row[]; failed: { r: Row; why: string }[]; running: boolean } | null>(null);
  const grantSelected = async () => {
    const todo = (rows ?? []).filter((r) => sel.has(r.id) && eligible(r));
    setAsk(false);
    setGrant({ done: 0, total: todo.length, issued: [], emailed: [], unsent: [], failed: [], running: true });
    const queue = [...todo];
    const granted: string[] = [];
    const worker = async () => {
      for (let r = queue.shift(); r; r = queue.shift()) {
        const row = r;
        try {
          const res = await api<{ temporary_pin: string | null; expires_at: string | null; emailed: boolean; delivery: string }>(`/employees/${row.id}/portal-access`, { body: { send_email: false } });
          granted.push(row.id);
          if (res.delivery === "link") setGrant((g) => g && { ...g, done: g.done + 1, ...(res.emailed ? { emailed: [...g.emailed, row] } : { unsent: [...g.unsent, row] }) });
          else setGrant((g) => g && { ...g, done: g.done + 1, issued: [...g.issued, { r: row, pin: res.temporary_pin!, expires_at: res.expires_at! }] });
        } catch (e: any) {
          setGrant((g) => g && { ...g, done: g.done + 1, failed: [...g.failed, { r: row, why: e?.detail ?? e?.title ?? e?.message ?? "Failed" }] });
        }
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    setGrant((g) => g && { ...g, running: false });
    setSel(new Set());
    // Show the new access straight away; the cached list is stale now.
    const done = new Set(granted);
    setRows((old) => old && old.map((r) => (done.has(r.id) ? { ...r, portal_access: "employee_portal" } : r)));
    cache.delete(ALL_EMPLOYEES);
  };
  const sheet = (g: NonNullable<typeof grant>) =>
    [...g.issued].sort((a, b) => a.r.employee_code.localeCompare(b.r.employee_code, "en", { numeric: true }));
  const until = (g: NonNullable<typeof grant>) => (g.issued[0] ? new Date(g.issued[0].expires_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "");
  const saveExcel = (g: NonNullable<typeof grant>) =>
    downloadXlsx(`Portal_PINs_${new Date().toISOString().slice(0, 10)}`, "Portal PINs", [
      [`Employee portal sign-in · temporary PINs, valid until ${until(g)}`],
      [],
      ["Code", "Employee", "Branch", "Temporary PIN"],
      ...sheet(g).map((x) => [x.r.employee_code, x.r.full_name, named(x.r.master_branch), x.pin]),
    ], { widths: [12, 30, 26, 16], bold: [0, 2] });
  const print = (g: NonNullable<typeof grant>) =>
    printPinSlips(sheet(g).map((x) => ({ ...x.r, pin: x.pin })), until(g));
  const actions = [
    can("employee.status.raise", "employee.status.approve") && { href: "/employees/status-requests", label: "Status requests", icon: "swap_horiz" },
    can("employee.bulk_import") && { href: "/employees/imports", label: "Bulk import", icon: "upload_file" },
  ].filter(Boolean) as { href: string; label: string; icon: string }[];

  return (
    <>
      <PageHead title="Employee master">
        <span className="head-count">
          Total active employees <b>{active ?? "…"}</b>
          {more && <span className="muted small"> · loading…</span>}
        </span>
        {sel.size > 0 && (
          <Button kind="main" icon="key" onClick={() => setAsk(true)}>Grant portal access ({sel.size})</Button>
        )}
        {can("employee.create") && (
          <Link className="btn main" href="/employees/new">
            <Icon name="add" /> Add employee
          </Link>
        )}
        {actions.length > 0 && (
          <div className="menu-wrap" ref={menuRef}>
            <Button onClick={() => setMenu(!menu)} aria-expanded={menu}>Actions <Icon name="expand_more" /></Button>
            {menu && (
              <div className="card menu menu-links">
                {actions.map((a) => (
                  <Link key={a.href} href={a.href}><Icon name={a.icon} /> {a.label}</Link>
                ))}
              </div>
            )}
          </div>
        )}
      </PageHead>
      <ErrorBox error={error} />
      <Card pad={false}>
        <Table
          tools={false}
          rows={rows}
          shownRef={shown}
          onRow={(r) => router.push(`/employees/${r.id}`)}
          empty="No employees yet."
          cols={[
            ...(canGrant ? [{
              h: <input type="checkbox" aria-label="Select all shown without portal access" title="Select everyone shown who has no portal access" checked={allShown} onChange={toggleAll} />,
              w: "44px",
              c: (r: Row) => eligible(r)
                ? <input type="checkbox" aria-label={`Select ${r.full_name}`} checked={sel.has(r.id)} onClick={(e) => e.stopPropagation()} onChange={() => toggle(r.id)} />
                : null,
            }] : []),
            { h: "Code", c: (r) => <Code>{r.employee_code}</Code> },
            { h: "Name", c: (r) => r.full_name },
            { h: "Mobile", c: (r) => r.mobile },
            { h: "Branch", c: (r) => named(r.master_branch) },
            { h: "Department", c: (r) => r.department?.name ?? "—" },
            { h: "Designation", c: (r) => r.designation?.name ?? "—" },
            { h: "Status", c: (r) => <Pill value={r.status} /> },
            { h: "Portal", c: (r) => <span className="row" style={{ gap: 4 }}><Pill value={r.portal_access} />{r.portal_access === "employee_portal" && r.has_email === false && <Pill value="no email" />}</span> },
          ]}
        />
      </Card>

      <Modal
        center
        open={ask}
        title={`Grant portal access to ${sel.size} employee${sel.size === 1 ? "" : "s"}?`}
        onClose={() => setAsk(false)}
        footer={<><Button onClick={() => setAsk(false)}>Cancel</Button><Button kind="main" onClick={grantSelected}>Grant access</Button></>}
      >
        <p style={{ margin: 0 }}>
          Each one is emailed a sign-in link for the employee portal and app. They open it and choose their own PIN.
          Portal access needs an email: anyone without one is skipped and listed on the next screen.
        </p>
      </Modal>

      <Modal
        open={!!grant}
        title={grant?.running ? `Granting access… ${grant.done} of ${grant.total}` : grant && grant.issued.length ? "Temporary PINs" : "Portal access granted"}
        onClose={() => !grant?.running && setGrant(null)}
        footer={grant && !grant.running && (
          <>
            {grant.issued.length > 0 && <Button icon="print" onClick={() => print(grant)}>Print slips</Button>}
            {grant.issued.length > 0 && <Button icon="table_view" onClick={() => saveExcel(grant)}>Excel</Button>}
            <Button kind="main" onClick={() => setGrant(null)}>Done</Button>
          </>
        )}
      >
        {grant && (
          <div className="stack">
            {!grant.running && grant.issued.length > 0 && (
              <div className="note">
                {grant.issued.length} employee{grant.issued.length === 1 ? "" : "s"} can now sign in. These PINs are shown only now and are not stored:
                print the slips or save the Excel before you close this. They are valid until {until(grant)}.
              </div>
            )}
            {!grant.running && grant.emailed.length > 0 && (
              <div className="note">
                {grant.emailed.length} employee{grant.emailed.length === 1 ? "" : "s"} emailed a sign-in link. Each opens the link and sets their own PIN.
              </div>
            )}
            {!grant.running && grant.unsent.length > 0 && (
              <div className="note">
                <b>{grant.unsent.length} granted, but the email could not be sent just now.</b> Open each one and use Send sign-in email:
                <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                  {grant.unsent.map((r) => <li key={r.id}>{r.employee_code} {r.full_name}</li>)}
                </ul>
              </div>
            )}
            {grant.failed.length > 0 && (
              <div className="note">
                <b>{grant.failed.length} not granted:</b>
                <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                  {grant.failed.map((f) => <li key={f.r.id}>{f.r.employee_code} {f.r.full_name}: {f.why}</li>)}
                </ul>
              </div>
            )}
            {grant.issued.length > 0 && (
              <Table
                fill={false}
                tools={false}
                rows={sheet(grant)}
                cols={[
                  { h: "Code", c: (x) => <Code>{x.r.employee_code}</Code> },
                  { h: "Employee", c: (x) => x.r.full_name },
                  { h: "Branch", c: (x) => named(x.r.master_branch) },
                  { h: "Temporary PIN", c: (x) => <b style={{ fontFamily: "monospace", letterSpacing: 3, fontSize: 15 }}>{x.pin}</b> },
                ]}
              />
            )}
          </div>
        )}
      </Modal>
    </>
  );
}
