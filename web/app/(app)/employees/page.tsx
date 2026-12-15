"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button, Card, Code, ErrorBox, Icon, PageHead, Pill, Table } from "@/components/ui";
import { ApiError, cache } from "@/lib/api";
import { ALL_EMPLOYEES, EmployeeRow, loadAllEmployees } from "@/lib/employees";
import { useCan } from "@/lib/hooks";
import { named } from "./parts";

type Row = EmployeeRow;

/**
 * Employee master: every employee, loaded page by page (200 a page) so the column filters cover the whole list.
 * Add employee is the main button; status requests and bulk import sit under Actions.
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
          onRow={(r) => router.push(`/employees/${r.id}`)}
          empty="No employees yet."
          cols={[
            { h: "Code", c: (r) => <Code>{r.employee_code}</Code> },
            { h: "Name", c: (r) => r.full_name },
            { h: "Mobile", c: (r) => r.mobile },
            { h: "Branch", c: (r) => named(r.master_branch) },
            { h: "Department", c: (r) => r.department?.name ?? "—" },
            { h: "Designation", c: (r) => r.designation?.name ?? "—" },
            { h: "Status", c: (r) => <Pill value={r.status} /> },
            { h: "Portal", c: (r) => <Pill value={r.portal_access} /> },
          ]}
        />
      </Card>
    </>
  );
}
