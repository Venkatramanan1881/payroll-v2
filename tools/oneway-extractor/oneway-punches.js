/*
 * oneway-punches.js — pull "Total Punches Report" attendance from payroll.oneway.org.in for a date range,
 * using YOUR OWN signed-in session, and write it in a layout payroll-v2's Attendance → Imports reads.
 *
 * Two ways to run it (no password is ever typed or stored by this script):
 *
 *  A) In the browser (simplest; the token never leaves the page)
 *     1. Sign in at https://payroll.oneway.org.in as usual.
 *     2. Open DevTools → Console, paste this whole file, then run e.g.
 *          await onewayPunches({ from: "2026-12-01", to: "2026-12-03" })
 *        A CSV downloads (oneway-punches_<from>_<to>.csv). Pass { format: "punch" } for the generic layout,
 *        { download: false } to only get { csv, stats } back.
 *
 *  B) From a terminal (Node 18+)
 *        $env:ONEWAY_TOKEN = "<value of localStorage.access_token from the signed-in tab>"
 *        node oneway-punches.js 2026-12-01 2026-12-03 [--format device|punch] [--out file.csv]
 *     The token is short-lived; when it expires (HTTP 401) sign in again and copy a fresh one.
 *
 * What it calls (one request per day):
 *   POST https://payroll.oneway.org.in/api/attendance-reports
 *   Authorization: Bearer <access_token>      Content-Type: application/json
 *   { "form_name": "Total_Punches_Report", "table_name": "attendance",
 *     "attendance_date_from": "YYYY-MM-DD", "attendance_date_to": "YYYY-MM-DD",
 *     "outlet_id": -1, "com_id": -1, "print_group_by": [], "order_by": [] }
 *   → { success, data: [ { attendance_date, outlet_name, employee_code, employee_name, dept_name,
 *                          punches: "07:21, 17:17" | "LEAVE", attendance_punch_count, ... } ] }
 *   One row per employee per outlet device they are enrolled on; "LEAVE" there means "no punch at this outlet".
 *
 * Output formats:
 *   device (default) — Date, Outlet, Code, Name, Department, PUNCHES: the device "Total Punches Report" columns.
 *       payroll-v2 recognises it (backend/crates/api/src/device_report.rs), maps Outlet → branch and builds
 *       external_id DEV-<code>-<yyyymmdd>-<hhmm>, so re-importing a day adds no duplicates.
 *   punch — external_id, punch_time, employee_code: the generic punch import, same DEV-… ids, times as RFC3339
 *       with +05:30. No branch column (payroll-v2 wants branch short codes there); punches count at the master branch.
 */
(function (root) {
  "use strict";

  const BASE = "https://payroll.oneway.org.in";
  const OFFSET = "+05:30";

  function days(from, to) {
    const re = /^\d{4}-\d{2}-\d{2}$/;
    if (!re.test(from) || !re.test(to)) throw new Error("Dates must be YYYY-MM-DD");
    const out = [];
    for (let d = new Date(from + "T00:00:00Z"); d <= new Date(to + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1)) {
      out.push(d.toISOString().slice(0, 10));
    }
    if (!out.length) throw new Error("'from' is after 'to'");
    if (out.length > 62) throw new Error("At most 62 days per run");
    return out;
  }

  // "7:21" / "07:21" → "07:21"; anything else → null
  function hhmm(t) {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(t).trim());
    if (!m) return null;
    const h = +m[1], mi = +m[2];
    return h < 24 && mi < 60 ? `${String(h).padStart(2, "0")}:${m[2]}` : null;
  }

  function csvCell(v) {
    const s = v == null ? "" : String(v).trim();
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  async function fetchDay(date, auth) {
    const res = await fetch(BASE + "/api/attendance-reports", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${auth.token}` },
      body: JSON.stringify({
        form_name: "Total_Punches_Report", table_name: "attendance",
        attendance_date_from: date, attendance_date_to: date,
        outlet_id: -1, com_id: -1, print_group_by: [], order_by: [],
      }),
    });
    const fresh = res.headers.get("X-New-Access-Token"); // the server rotates the token now and then
    if (fresh) auth.token = fresh;
    if (res.status === 401) throw new Error("401: the session expired — sign in again (and copy a fresh token for the CLI)");
    const body = await res.json().catch(() => null);
    if (!res.ok || !body || body.success === false) throw new Error(`${date}: HTTP ${res.status} ${body && body.message || ""}`);
    return Array.isArray(body.data) ? body.data : [];
  }

  function build(rows, format) {
    const stats = { rows: rows.length, rowsWithPunches: 0, punches: 0, employees: 0, days: 0, badTimes: 0, outlets: {} };
    const emps = new Set(), ds = new Set();
    let lines;
    if (format === "punch") {
      // (date, code) → set of minutes; the same minute at two outlets is kept once
      const byDay = new Map();
      for (const r of rows) {
        const p = String(r.punches || "").trim();
        if (!p || /^leave$/i.test(p)) continue;
        const key = `${r.attendance_date}|${String(r.employee_code).trim()}`;
        if (!byDay.has(key)) byDay.set(key, new Set());
        for (const t of p.split(",")) { const m = hhmm(t); m ? byDay.get(key).add(m) : t.trim() && stats.badTimes++; }
      }
      lines = [["external_id", "punch_time", "employee_code"]];
      for (const [key, mins] of [...byDay].sort()) {
        const [date, code] = key.split("|");
        for (const m of [...mins].sort()) {
          lines.push([`DEV-${code}-${date.replace(/-/g, "")}-${m.replace(":", "")}`, `${date}T${m}:00${OFFSET}`, code]);
          emps.add(code); ds.add(date); stats.punches++;
        }
      }
    } else {
      lines = [["Date", "Outlet", "Code", "Name", "Department", "PUNCHES"]];
      for (const r of rows) {
        lines.push([r.attendance_date, r.outlet_name, r.employee_code, r.employee_name, r.dept_name, r.punches]);
        const p = String(r.punches || "").trim();
        if (!p || /^leave$/i.test(p)) continue;
        for (const t of p.split(",")) { if (hhmm(t)) stats.punches++; else if (t.trim()) stats.badTimes++; }
        emps.add(String(r.employee_code)); ds.add(r.attendance_date);
      }
    }
    for (const r of rows) {
      const p = String(r.punches || "").trim();
      if (p && !/^leave$/i.test(p)) { stats.rowsWithPunches++; stats.outlets[r.outlet_name] = (stats.outlets[r.outlet_name] || 0) + 1; }
    }
    stats.employees = emps.size; stats.days = ds.size;
    return { csv: lines.map((l) => l.map(csvCell).join(",")).join("\r\n") + "\r\n", stats };
  }

  async function extract({ from, to, token, format = "device", log = () => {} }) {
    if (!token) throw new Error("No access token");
    if (format !== "device" && format !== "punch") throw new Error("format must be device or punch");
    const auth = { token };
    const rows = [];
    for (const d of days(from, to)) {
      const got = await fetchDay(d, auth);
      log(`${d}: ${got.length} rows`);
      rows.push(...got);
    }
    return build(rows, format);
  }

  // ---- browser entry point ----
  async function onewayPunches({ from, to, format = "device", download = true } = {}) {
    const token = root.localStorage && root.localStorage.getItem("access_token");
    const out = await extract({ from, to, token, format, log: (m) => console.log(m) });
    if (download) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob(["﻿" + out.csv], { type: "text/csv" }));
      a.download = `oneway-punches_${from}_${to}${format === "punch" ? "_punch" : ""}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }
    console.table(out.stats);
    return download ? out.stats : out;
  }

  if (typeof window !== "undefined") {
    root.onewayPunches = onewayPunches;
    root.__onewayBuild = build; // exposed for testing
  }

  // ---- Node CLI entry point ----
  if (typeof module !== "undefined" && typeof require !== "undefined" && require.main === module) {
    const args = process.argv.slice(2);
    const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args.splice(i, 2)[1] : d; };
    const format = opt("--format", "device");
    const [from, to = from] = args;
    if (!from) {
      console.error("usage: node oneway-punches.js FROM [TO] [--format device|punch] [--out file.csv]  (env ONEWAY_TOKEN)");
      process.exit(2);
    }
    const out = opt("--out", `oneway-punches_${from}_${to}${format === "punch" ? "_punch" : ""}.csv`);
    extract({ from, to, token: process.env.ONEWAY_TOKEN, format, log: (m) => console.error(m) })
      .then((r) => {
        require("fs").writeFileSync(out, "﻿" + r.csv);
        console.error(`wrote ${out}`);
        console.error(JSON.stringify(r.stats, null, 2));
      })
      .catch((e) => { console.error(String(e.message || e)); process.exit(1); });
  }
})(typeof window !== "undefined" ? window : globalThis);
