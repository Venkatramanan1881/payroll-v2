"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { useAccess, useCanManage } from "@/lib/hooks";
import { NAV } from "@/lib/nav";
import { Icon } from "./ui";

type Hit = { href: string; label: string; sub: string; icon: string };
type Emp = { id: string; employee_code: string; full_name: string };

/** Top-bar search: the menu pages the user can open, and employees by name, code or mobile. Ctrl+K or / focuses it. */
export function GlobalSearch() {
  const router = useRouter();
  const can = useCanManage();
  const isEmp = useAccess().user.kind === "employee";
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const [emps, setEmps] = useState<Hit[] | null>([]);
  const people = can("employee.view");

  // Ctrl+K anywhere, or "/" when not typing in a field.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest("input, textarea, select, [contenteditable]");
      if ((e.key === "k" && (e.ctrlKey || e.metaKey)) || (e.key === "/" && !typing)) {
        e.preventDefault();
        input.current?.focus();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", down);
    return () => document.removeEventListener("mousedown", down);
  }, [open]);

  const term = q.trim().toLowerCase();
  // Employees from the API once 2 characters are typed; the latest answer wins.
  useEffect(() => {
    if (!people || term.length < 2) return setEmps([]);
    setEmps(null);
    let live = true;
    const t = setTimeout(() => {
      api<{ items: Emp[] }>("/employees", { query: { q: term, limit: 6 } })
        .then((r) => live && setEmps(r.items.map((e) => ({ href: `/employees/${e.id}`, label: e.full_name, sub: e.employee_code, icon: "person" }))))
        .catch(() => live && setEmps([]));
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [term, people]);

  const pages: Hit[] = term
    ? NAV.flatMap((s) => s.pages.filter((p) => (p.self ? isEmp : p.perm ? can(...p.perm) : !isEmp || can("employee.view")) && `${s.label} ${p.label}`.toLowerCase().includes(term)).map((p) => ({ href: p.href, label: p.label, sub: s.label, icon: p.icon }))).slice(0, 6)
    : [];
  const hits = [...pages, ...(emps ?? [])];

  const go = (h: Hit) => {
    setOpen(false);
    setQ("");
    input.current?.blur();
    router.push(h.href);
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setAt((at + 1) % Math.max(1, hits.length)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setAt((at - 1 + hits.length) % Math.max(1, hits.length)); }
    else if (e.key === "Enter" && hits[at]) go(hits[at]);
    else if (e.key === "Escape") { setOpen(false); input.current?.blur(); }
  };

  const group = (title: string, list: Hit[], offset: number) =>
    list.length > 0 && (
      <div role="group" aria-label={title}>
        <div className="gs-title">{title}</div>
        {list.map((h, i) => (
          <button key={h.href} role="option" aria-selected={at === offset + i} className={`gs-hit${at === offset + i ? " on" : ""}`} onMouseEnter={() => setAt(offset + i)} onMouseDown={(e) => e.preventDefault()} onClick={() => go(h)}>
            <Icon name={h.icon} />
            <span className="gs-label">{h.label}</span>
            <span className="muted small">{h.sub}</span>
          </button>
        ))}
      </div>
    );

  return (
    <div className="gs" ref={box}>
      <label className="gs-field">
        <Icon name="search" />
        <input ref={input} value={q} placeholder={people ? "Search pages and employees" : "Search pages"} aria-label="Search" role="combobox" aria-expanded={open && !!term} aria-controls="gs-list"
          onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setAt(0); setOpen(true); }} onKeyDown={keys} />
        <kbd>Ctrl K</kbd>
      </label>
      {open && term && (
        <div id="gs-list" className="gs-list card" role="listbox">
          {group("Pages", pages, 0)}
          {group("Employees", emps ?? [], pages.length)}
          {emps === null && <div className="gs-note muted small">Searching employees…</div>}
          {emps !== null && hits.length === 0 && <div className="gs-note muted small">Nothing matches "{q.trim()}".</div>}
        </div>
      )}
    </div>
  );
}
