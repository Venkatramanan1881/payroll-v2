import { named } from "@/app/(app)/employees/parts";

/** Opens a print window with one cut-out slip per employee: name, code, branch and temporary PIN. */
export function printPinSlips(rows: { employee_code: string; full_name: string; master_branch?: unknown; pin: string }[], until: string) {
  const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const w = window.open("", "_blank", "width=800,height=900");
  if (!w) return;
  const branch = (r: { master_branch?: unknown }) => (r.master_branch ? esc(String(named(r.master_branch as any))) : "");
  w.document.write(`<!doctype html><title>Portal PINs</title><style>
    body{font:14px system-ui,sans-serif;margin:24px;color:#111} h1{font-size:18px;margin:0 0 4px} p{margin:0 0 16px;color:#555}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:10px} .slip{border:1px dashed #999;border-radius:8px;padding:12px 14px;break-inside:avoid}
    .slip b{display:block;font-size:15px} .pin{font:600 22px ui-monospace,monospace;letter-spacing:4px;margin-top:6px} small{color:#555}
    </style><h1>Employee portal sign-in</h1><p>Sign in with <b>Employee code</b> and the temporary PIN, then choose your own PIN. Temporary PINs are valid until ${esc(until)}.</p>
    <div class="grid">${rows.map((x) => `<div class="slip"><b>${esc(x.full_name)}</b><small>Code ${esc(x.employee_code)}${branch(x) ? ` · ${branch(x)}` : ""}</small><div class="pin">${esc(x.pin)}</div></div>`).join("")}</div>`);
  w.document.close();
  w.focus();
  w.print();
}
