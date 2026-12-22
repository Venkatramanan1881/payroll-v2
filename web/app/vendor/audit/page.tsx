"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AccountMenu, ThemeToggle } from "@/components/Shell";
import { Button, Card, Code, ErrorBox, Field, fmtTime, Modal, MultiSelect, PageHead, Select, Table, Tabs } from "@/components/ui";
import { api, ApiError, download, tokens } from "@/lib/api";
import { useApi } from "@/lib/hooks";

// Vendor audit log (US-VC-01, US-VC-02): every organisation's audit log, and the vendor's own actions.
type Org = { id: string; short_code: string; name: string };
type Entry = {
  id: number;
  occurred_at: string;
  organisation: Org;
  actor_kind: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_user_kind: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  old_values: unknown;
  new_values: unknown;
  reason: string | null;
  correlation_id: string | null;
};
type VEntry = {
  id: number;
  occurred_at: string;
  vendor_user: { id: string; name: string; email: string };
  action: string;
  target_type: string;
  target_id: string | null;
  organisation: Org | null;
  plan: { id: string; code: string; name: string } | null;
  old_values: unknown;
  new_values: unknown;
  reason: string | null;
  correlation_id: string | null;
};
type Options = { actions: string[]; target_types: string[]; vendor_actions: string[]; vendor_users: { id: string; name: string; email: string }[] };
type Page<T> = { items: T[]; next_before: number | null };

const blankOrg = { org_id: [] as string[], from: "", to: "", action: "", actor_kind: "", target_type: "" };
const blankVendor = { org_id: [] as string[], from: "", to: "", action: "", vendor_user_id: "" };
const ACTOR_KINDS = [
  { value: "", label: "Any" },
  { value: "user", label: "Organisation user" },
  { value: "vendor", label: "Vendor" },
  { value: "system", label: "System" },
];
const any = (xs: string[] = []) => [{ value: "", label: "Any" }, ...xs.map((x) => ({ value: x, label: x }))];
const count = (f: Record<string, string | string[]>) => Object.values(f).filter((v) => (Array.isArray(v) ? v.length : v)).length;

function actorLabel(e: Entry) {
  if (e.actor_kind === "system") return "System";
  const who = e.actor_name ?? e.actor_id?.slice(0, 8) ?? "—";
  return e.actor_kind === "vendor" ? `${who} (vendor)` : e.actor_user_kind ? `${who} (${e.actor_user_kind})` : who;
}

function Values({ old, now }: { old: unknown; now: unknown }) {
  return (
    <div className="grid2">
      <div><h3 className="small muted">Before</h3><pre className="json">{JSON.stringify(old, null, 2) ?? "—"}</pre></div>
      <div><h3 className="small muted">After</h3><pre className="json">{JSON.stringify(now, null, 2) ?? "—"}</pre></div>
    </div>
  );
}

export default function VendorAudit() {
  const router = useRouter();
  useEffect(() => {
    if (!tokens.get()) router.replace("/vendor/login");
  }, [router]);
  const [tab, setTab] = useState<"orgs" | "vendor">("orgs");
  const orgs = useApi<{ items: Org[] }>("/vendor/organisations");
  const opts = useApi<Options>("/vendor/audit/options");
  const orgOptions = (orgs.data?.items ?? []).map((o) => ({ value: o.id, label: `${o.short_code} · ${o.name}` }));

  return (
    <div className="portal">
      <header className="topbar">
        <span className="logo">HR</span>
        <div className="crumb">
          <Link href="/vendor">Vendor console</Link>
          <span aria-hidden>/</span>
          <b>Audit log</b>
        </div>
        <ThemeToggle />
        <AccountMenu name="Vendor" sub="Vendor console" signOutTo="/vendor/login" />
      </header>
      <main className="content">
        <PageHead title="Audit log">
          <Button icon="arrow_back" onClick={() => router.push("/vendor")}>Organisations</Button>
        </PageHead>
        <div style={{ marginBottom: 16 }}>
          <Tabs value={tab} onChange={setTab} tabs={[{ value: "orgs", label: "Organisations" }, { value: "vendor", label: "Vendor actions" }]} />
        </div>
        <ErrorBox error={orgs.error ?? opts.error} />
        {tab === "orgs" ? <OrgLog orgOptions={orgOptions} opts={opts.data ?? undefined} /> : <VendorLog orgOptions={orgOptions} opts={opts.data ?? undefined} />}
      </main>
    </div>
  );
}

function OrgLog({ orgOptions, opts }: { orgOptions: { value: string; label: string }[]; opts?: Options }) {
  const [f, setF] = useState(blankOrg);
  const [applied, setApplied] = useState(blankOrg);
  const [items, setItems] = useState<Entry[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [open, setOpen] = useState<Entry | null>(null);
  const [same, setSame] = useState<Entry[] | null>(null);
  const [exporting, setExporting] = useState(false);

  const load = async (before?: number) => {
    setError(null);
    try {
      const r = await api<Page<Entry>>("/vendor/audit", { query: { ...applied, limit: 100, before } });
      setItems((cur) => (before ? [...(cur ?? []), ...r.items] : r.items));
      setNext(r.next_before);
    } catch (e) {
      setError(e as ApiError);
      if (!before) setItems([]);
    }
  };
  useEffect(() => {
    setItems(null);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied]);

  const exportXlsx = async () => {
    setError(null);
    setExporting(true);
    try {
      await download("/vendor/audit/export", `audit-log-${new Date().toISOString().slice(0, 10)}.xlsx`, applied);
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setExporting(false);
    }
  };
  // AC-VC-01.4: the other entries written by the same request, from the loaded list.
  const showSame = (e: Entry) => setSame((items ?? []).filter((x) => x.correlation_id && x.correlation_id === e.correlation_id));
  const on = count(applied);

  return (
    <>
      <Card>
        <div className="filters">
          <Field label="Organisations">
            <MultiSelect value={f.org_id} onChange={(v) => setF({ ...f, org_id: v })} options={orgOptions} placeholder="All organisations" />
          </Field>
          <Field label="From"><input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
          <Field label="To"><input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
          <Field label="Action"><Select value={f.action} onChange={(v) => setF({ ...f, action: v })} options={any(opts?.actions)} search /></Field>
          <Field label="Actor type"><Select value={f.actor_kind} onChange={(v) => setF({ ...f, actor_kind: v })} options={ACTOR_KINDS} /></Field>
          <Field label="Target type"><Select value={f.target_type} onChange={(v) => setF({ ...f, target_type: v })} options={any(opts?.target_types)} /></Field>
        </div>
        <div className="row" style={{ marginTop: 12, gap: 8, flexWrap: "wrap" }}>
          <Button kind="main" icon="search" onClick={() => setApplied({ ...f })}>Search</Button>
          <Button icon="filter_alt_off" disabled={!on && !count(f)} onClick={() => { setF(blankOrg); setApplied(blankOrg); }}>Clear filters</Button>
          <Button icon="download" disabled={exporting} onClick={exportXlsx}>{exporting ? "Exporting…" : "Export to Excel"}</Button>
          <span className="muted small">{on ? `${on} filter${on > 1 ? "s" : ""} on` : "No filters: every organisation"}</span>
        </div>
      </Card>
      <ErrorBox error={error} />
      <Card pad={false}>
        <Table
          name="vendor-audit"
          rows={items}
          onRow={setOpen}
          empty="No audit entries match."
          cols={[
            { h: "When", c: (e) => fmtTime(e.occurred_at), w: "130px" },
            { h: "Org", c: (e) => <span title={e.organisation.name}>{e.organisation.short_code}</span>, w: "80px" },
            { h: "Actor", c: actorLabel },
            { h: "Action", c: (e) => <Code>{e.action}</Code> },
            { h: "Target", c: (e) => e.target_type },
            { h: "Reason", c: (e) => e.reason ?? <span className="muted">—</span> },
          ]}
        />
      </Card>
      {next && (
        <div style={{ marginTop: 12 }}>
          <Button onClick={() => load(next)}>Load more</Button>
        </div>
      )}
      <Modal open={!!open} wide title={open ? `${open.action} · ${open.organisation.short_code}` : ""} onClose={() => setOpen(null)}>
        {open && (
          <div className="stack">
            <dl className="kv">
              <dt>When</dt><dd>{new Date(open.occurred_at).toLocaleString("en-IN")}</dd>
              <dt>Organisation</dt><dd>{open.organisation.short_code} · {open.organisation.name}</dd>
              <dt>Actor</dt><dd>{actorLabel(open)} <span className="muted small">{open.actor_id}</span></dd>
              <dt>Target</dt><dd>{open.target_type} <span className="muted small">{open.target_id}</span></dd>
              <dt>Reason</dt><dd>{open.reason ?? "—"}</dd>
              <dt>Correlation id</dt>
              <dd>
                <code>{open.correlation_id ?? "—"}</code>{" "}
                {open.correlation_id && <Button kind="link" onClick={() => showSame(open)}>Same request</Button>}
              </dd>
            </dl>
            <Values old={open.old_values} now={open.new_values} />
          </div>
        )}
      </Modal>
      <Modal open={!!same} wide title="Entries from the same request" onClose={() => setSame(null)}>
        {same && (
          <Table
            name="vendor-audit-same"
            rows={same}
            onRow={(e) => { setSame(null); setOpen(e); }}
            empty="None loaded."
            cols={[
              { h: "When", c: (e) => fmtTime(e.occurred_at) },
              { h: "Action", c: (e) => <Code>{e.action}</Code> },
              { h: "Target", c: (e) => <>{e.target_type} <span className="muted small">{e.target_id?.slice(0, 8)}</span></> },
            ]}
          />
        )}
      </Modal>
    </>
  );
}

function VendorLog({ orgOptions, opts }: { orgOptions: { value: string; label: string }[]; opts?: Options }) {
  const [f, setF] = useState(blankVendor);
  const [applied, setApplied] = useState(blankVendor);
  const [items, setItems] = useState<VEntry[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [open, setOpen] = useState<VEntry | null>(null);
  const users = [{ value: "", label: "Anyone" }, ...(opts?.vendor_users ?? []).map((u) => ({ value: u.id, label: u.name }))];

  const load = async (before?: number) => {
    setError(null);
    try {
      const r = await api<Page<VEntry>>("/vendor/audit/vendor-actions", { query: { ...applied, limit: 100, before } });
      setItems((cur) => (before ? [...(cur ?? []), ...r.items] : r.items));
      setNext(r.next_before);
    } catch (e) {
      setError(e as ApiError);
      if (!before) setItems([]);
    }
  };
  useEffect(() => {
    setItems(null);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied]);
  const target = (e: VEntry) =>
    e.plan ? `Plan ${e.plan.name}` : e.organisation ? `${e.organisation.short_code} · ${e.organisation.name}` : e.target_type;

  return (
    <>
      <Card>
        <div className="filters">
          <Field label="From"><input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
          <Field label="To"><input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
          <Field label="Vendor user"><Select value={f.vendor_user_id} onChange={(v) => setF({ ...f, vendor_user_id: v })} options={users} /></Field>
          <Field label="Action"><Select value={f.action} onChange={(v) => setF({ ...f, action: v })} options={any(opts?.vendor_actions)} /></Field>
          <Field label="Organisations">
            <MultiSelect value={f.org_id} onChange={(v) => setF({ ...f, org_id: v })} options={orgOptions} placeholder="All" />
          </Field>
        </div>
        <div className="row" style={{ marginTop: 12, gap: 8 }}>
          <Button kind="main" icon="search" onClick={() => setApplied({ ...f })}>Search</Button>
          <Button icon="filter_alt_off" disabled={!count(applied) && !count(f)} onClick={() => { setF(blankVendor); setApplied(blankVendor); }}>Clear filters</Button>
        </div>
      </Card>
      <ErrorBox error={error} />
      <Card pad={false}>
        <Table
          name="vendor-actions"
          rows={items}
          onRow={setOpen}
          empty="No vendor actions match."
          cols={[
            { h: "When", c: (e) => fmtTime(e.occurred_at), w: "130px" },
            { h: "Vendor user", c: (e) => e.vendor_user.name },
            { h: "Action", c: (e) => <Code>{e.action}</Code> },
            { h: "About", c: target },
            { h: "Reason", c: (e) => e.reason ?? <span className="muted">—</span> },
          ]}
        />
      </Card>
      {next && (
        <div style={{ marginTop: 12 }}>
          <Button onClick={() => load(next)}>Load more</Button>
        </div>
      )}
      <Modal open={!!open} wide title={open ? open.action : ""} onClose={() => setOpen(null)}>
        {open && (
          <div className="stack">
            <dl className="kv">
              <dt>When</dt><dd>{new Date(open.occurred_at).toLocaleString("en-IN")}</dd>
              <dt>Vendor user</dt><dd>{open.vendor_user.name} <span className="muted small">{open.vendor_user.email}</span></dd>
              <dt>About</dt><dd>{target(open)} <span className="muted small">{open.target_id}</span></dd>
              <dt>Reason</dt><dd>{open.reason ?? "—"}</dd>
              <dt>Correlation id</dt><dd><code>{open.correlation_id ?? "—"}</code></dd>
            </dl>
            <Values old={open.old_values} now={open.new_values} />
          </div>
        )}
      </Modal>
    </>
  );
}
