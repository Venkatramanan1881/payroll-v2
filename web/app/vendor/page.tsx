"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AccountMenu, ThemeToggle } from "@/components/Shell";
import {
  Button,
  Card,
  Code,
  ErrorBox,
  Field,
  Icon,
  Kpi,
  Modal,
  PageHead,
  Pill,
  ReasonDialog,
  Select,
  Table,
} from "@/components/ui";
import { api, tokens } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";

// Vendor console V1–V4: organisations, their plan and employee limit, suspend/reactivate; plans.
type Plan = { id: string; code: string; name: string };
type PlanRow = Plan & { includes_mobile_app: boolean; state: string; orgs: number; employees: number };
const blankPlan = { code: "", name: "", includes_mobile_app: true };
type Org = {
  id: string;
  short_code: string;
  name: string;
  state: string;
  plan: Plan;
  employee_limit: number;
  limit_behaviour: string;
  employee_count: number;
  created_at: string;
  version: number;
};

const BEHAVIOURS = [
  { value: "block", label: "Block new joiners" },
  { value: "allow_and_alert", label: "Allow and alert" },
];

// Operator dashboard: customer, usage and plan figures across every organisation (GET /vendor/dashboard).
type Dash = {
  summary: { orgs_total: number; orgs_active: number; orgs_suspended: number; orgs_new_this_month: number; licensed: number };
  employees_total: number;
  limits: { count: number; items: { id: string; short_code: string; name: string; employees: number; limit: number; behaviour: string; pct: number }[] };
  plans: { code: string; name: string; orgs: number; employees: number }[];
  recent: { id: string; short_code: string; name: string; plan: string; state: string; employees: number; created_at: string }[];
  orgs: OrgTileData[];
};
type OrgTileData = {
  id: string; short_code: string; name: string; state: string; plan: string; employees: number; limit: number;
  users_active: number; admins_invited: number; devices: number; devices_online: number;
  punches_today: number; punches_7d: number; last_punch_at: string | null; present_yesterday: number; marked_yesterday: number;
};
const blank = {
  short_code: "",
  name: "",
  plan_id: "",
  employee_limit: "100",
  limit_behaviour: "block",
  admin_email: "",
  admin_name: "",
};

export default function Vendor() {
  const router = useRouter();
  useEffect(() => {
    if (!tokens.get()) router.replace("/vendor/login");
  }, [router]);
  const orgs = useApi<{ items: Org[] }>("/vendor/organisations");
  const dash = useApi<Dash>("/vendor/dashboard");
  const planList = useApi<{ items: PlanRow[] }>("/vendor/plans");
  const [planForm, setPlanForm] = useState<typeof blankPlan | null>(null);
  const [planEdit, setPlanEdit] = useState<PlanRow | null>(null);
  const act = useAction();
  const [form, setForm] = useState<typeof blank | null>(null);
  const [edit, setEdit] = useState<Org | null>(null);
  const [flip, setFlip] = useState<Org | null>(null);
  const [made, setMade] = useState<{ email: string; emailed: boolean } | null>(null);
  // Invitation link for an organisation's first admin: shown after creating it, or fetched again later.
  const [invite, setInvite] = useState<{ org: string; email: string; link: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const linkFor = (token: string) => `${window.location.origin}/accept-invite?token=${encodeURIComponent(token)}`;
  const inviteLink = (o: { id: string; name: string }) =>
    act
      .run(() => api<{ invite_token: string; email: string }>(`/vendor/organisations/${o.id}/invite-link`, { method: "POST" }))
      .then((r) => r && (setCopied(false), setInvite({ org: o.name, email: r.email, link: linkFor(r.invite_token) })));

  // Only active plans can be picked; an organisation's current plan is kept in its own list even if retired.
  const planOption = (p: Plan) => ({ value: p.id, label: `${p.name} (${p.code})` });
  const plans = (planList.data?.items ?? []).filter((p) => p.state === "active").map(planOption);
  const plansFor = (current: Plan) => (plans.some((p) => p.value === current.id) ? plans : [planOption(current), ...plans]);
  const reloadAll = () => { orgs.reload(); dash.reload(); planList.reload(); };
  const createPlan = () =>
    act.run(() => api("/vendor/plans", { body: planForm })).then((r) => r && (setPlanForm(null), reloadAll()));
  const savePlan = (p: PlanRow, body: Partial<PlanRow>) =>
    act.run(() => api(`/vendor/plans/${p.id}`, { method: "PATCH", body })).then((r) => r && (setPlanEdit(null), reloadAll()));
  const set = (k: keyof typeof blank, v: string) =>
    form && setForm({ ...form, [k]: v });

  const create = () =>
    act
      .run(() =>
        api<{ invite_token: string; emailed: boolean }>("/vendor/organisations", {
          body: { ...form, employee_limit: Number(form!.employee_limit) },
        }),
      )
      .then((r) => {
        if (!r) return;
        setMade({ email: form!.admin_email, emailed: r.emailed });
        setCopied(false);
        setInvite({ org: form!.name, email: form!.admin_email, link: linkFor(r.invite_token) });
        setForm(null);
        reloadAll();
      });
  const save = () =>
    act
      .run(() =>
        api(`/vendor/organisations/${edit!.id}`, {
          method: "PATCH",
          version: edit!.version,
          body: {
            plan_id: edit!.plan.id,
            employee_limit: Number(edit!.employee_limit),
            limit_behaviour: edit!.limit_behaviour,
          },
        }),
      )
      .then((r) => r && (setEdit(null), reloadAll()));
  const toggle = (reason: string) =>
    act
      .run(() =>
        api(
          `/vendor/organisations/${flip!.id}/${flip!.state === "active" ? "suspend" : "reactivate"}`,
          { version: flip!.version, body: { reason } },
        ),
      )
      .then((r) => r && (setFlip(null), orgs.reload(), dash.reload()));
  // Opens a 1-hour session in the organisation as its own administrator (logged in its audit log), then
  // switches this browser to it: the vendor session is replaced, so coming back means signing in again.
  const [entering, setEntering] = useState<string | null>(null);
  const logIn = (o: { id: string }) => {
    setEntering(o.id);
    act
      .run(() => api<{ access_token: string; refresh_token: string }>(`/vendor/organisations/${o.id}/sign-in`, { method: "POST" }))
      .then((t) => {
        setEntering(null);
        if (!t) return;
        tokens.set(t);
        window.location.assign("/attendance/reports?report=r1");
      });
  };
  const list = orgs.data?.items;

  return (
    <div className="portal">
      <header className="topbar">
        <span className="logo">HR</span>
        <div className="crumb">
          <span>Vendor console</span>
          <span aria-hidden>/</span>
          <b>Organisations</b>
        </div>
        <ThemeToggle />
        <AccountMenu name="Vendor" sub="Vendor console" signOutTo="/vendor/login" />
      </header>
      <main className="content">
        <PageHead
          title="Organisations"
        >
          <Button icon="history" onClick={() => router.push("/vendor/audit")}>Audit log</Button>
          <Button icon="add" onClick={() => { act.setError(null); setPlanForm({ ...blankPlan }); }}>New plan</Button>
          <Button
            icon="add"
            kind="main"
            onClick={() => {
              act.setError(null);
              setForm({ ...blank, plan_id: plans[0]?.value ?? "" });
            }}
          >
            New organisation
          </Button>
        </PageHead>
        <ErrorBox error={dash.error} />
        <VendorDashboard d={dash.data} onLogIn={(o) => { act.setError(null); logIn(o); }} onInvite={(o) => { act.setError(null); inviteLink(o); }} entering={entering} />
        {made && (
          <div className="note" style={{ marginBottom: 16 }}>
            {made.emailed
              ? <>Organisation created. An email with a sign-in link is on its way to {made.email}; it leads to the invitation. You can also copy the link below and send it yourself; it&apos;s on the organisation&apos;s tile under Invite link too.</>
              : <>Organisation created. Send the invitation link to {made.email}; it&apos;s also on the organisation&apos;s tile under Invite link.</>}
          </div>
        )}
        <ErrorBox error={orgs.error} />
        {!form && !edit && !flip && !planForm && !planEdit && !invite && <ErrorBox error={act.error} />}
        <Card pad={false}>
          <Table
            name="organisations"
            rows={list}
            empty="No organisations yet."
            cols={[
              { h: "Code", c: (o) => o.short_code, w: "90px" },
              { h: "Name", c: (o) => o.name },
              { h: "Plan", c: (o) => o.plan.name },
              {
                h: "Employees",
                c: (o) => `${o.employee_count} / ${o.employee_limit}`,
                right: true,
              },
              {
                h: "Over limit",
                c: (o) =>
                  BEHAVIOURS.find((b) => b.value === o.limit_behaviour)?.label,
              },
              { h: "State", c: (o) => <Pill value={o.state} /> },
              {
                h: "",
                right: true,
                c: (o) => (
                  <div className="row" style={{ justifyContent: "flex-end" }}>
                    <Button
                      kind="link"
                      disabled={entering !== null}
                      onClick={() => {
                        act.setError(null);
                        logIn(o);
                      }}
                    >
                      {entering === o.id ? "Logging in…" : "Log in"}
                    </Button>
                    <Button
                      kind="link"
                      onClick={() => {
                        act.setError(null);
                        setEdit(o);
                      }}
                    >
                      Edit
                    </Button>
                    <Button
                      kind="link"
                      onClick={() => {
                        act.setError(null);
                        setFlip(o);
                      }}
                    >
                      {o.state === "active" ? "Suspend" : "Reactivate"}
                    </Button>
                  </div>
                ),
              },
            ]}
          />
        </Card>

        <PageHead title="Plans" />
        <ErrorBox error={planList.error} />
        <Card pad={false}>
          <Table
            name="plans"
            rows={planList.data?.items}
            empty="No plans yet."
            search={false}
            cols={[
              { h: "Code", c: (p) => <Code>{p.code}</Code>, w: "140px" },
              { h: "Name", c: (p) => p.name },
              { h: "Mobile app", c: (p) => (p.includes_mobile_app ? "Included" : "Not included") },
              { h: "Organisations", c: (p) => p.orgs, right: true },
              { h: "Employees", c: (p) => p.employees, right: true },
              { h: "State", c: (p) => <Pill value={p.state === "inactive" ? "retired" : p.state} /> },
              {
                h: "",
                right: true,
                c: (p) => (
                  <div className="row" style={{ justifyContent: "flex-end" }}>
                    <Button kind="link" onClick={() => { act.setError(null); setPlanEdit(p); }}>Edit</Button>
                    <Button kind="link" disabled={act.busy} onClick={() => { act.setError(null); savePlan(p, { state: p.state === "active" ? "inactive" : "active" }); }}>
                      {p.state === "active" ? "Retire" : "Reactivate"}
                    </Button>
                  </div>
                ),
              },
            ]}
          />
        </Card>
        <p className="muted small" style={{ marginTop: 8 }}>
          A retired plan can't be picked for an organisation. Organisations already on it keep it until you move them.
        </p>

        <Modal
          open={!!planForm}
          title="New plan"
          onClose={() => setPlanForm(null)}
          footer={
            <>
              <Button onClick={() => setPlanForm(null)}>Cancel</Button>
              <Button kind="main" disabled={act.busy} onClick={createPlan}>Create</Button>
            </>
          }
        >
          {planForm && (
            <div className="grid2">
              <Field label="Code" name="code" error={act.error} hint="Lower-case letters, digits or _, e.g. standard">
                <input value={planForm.code} maxLength={30} onChange={(e) => setPlanForm({ ...planForm, code: e.target.value.toLowerCase() })} />
              </Field>
              <Field label="Name" name="name" error={act.error}>
                <input value={planForm.name} onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })} />
              </Field>
              <label className="check">
                <input type="checkbox" checked={planForm.includes_mobile_app} onChange={(e) => setPlanForm({ ...planForm, includes_mobile_app: e.target.checked })} />
                Includes the mobile app
              </label>
            </div>
          )}
          <ErrorBox error={act.error} fields={["code", "name", "includes_mobile_app"]} />
        </Modal>

        <Modal
          open={!!planEdit}
          title={`Edit plan ${planEdit?.code ?? ""}`}
          onClose={() => setPlanEdit(null)}
          footer={
            <>
              <Button onClick={() => setPlanEdit(null)}>Cancel</Button>
              <Button kind="main" disabled={act.busy} onClick={() => planEdit && savePlan(planEdit, { name: planEdit.name, includes_mobile_app: planEdit.includes_mobile_app })}>Save</Button>
            </>
          }
        >
          {planEdit && (
            <div className="grid2">
              <Field label="Name" name="name" error={act.error} hint={`Code ${planEdit.code} can't change`}>
                <input value={planEdit.name} onChange={(e) => setPlanEdit({ ...planEdit, name: e.target.value })} />
              </Field>
              <label className="check">
                <input type="checkbox" checked={planEdit.includes_mobile_app} onChange={(e) => setPlanEdit({ ...planEdit, includes_mobile_app: e.target.checked })} />
                Includes the mobile app
              </label>
            </div>
          )}
          <ErrorBox error={act.error} fields={["name", "includes_mobile_app"]} />
        </Modal>

        <Modal
          open={!!form}
          title="New organisation"
          onClose={() => setForm(null)}
          footer={
            <>
              <Button onClick={() => setForm(null)}>Cancel</Button>
              <Button kind="main" disabled={act.busy} onClick={create}>
                Create
              </Button>
            </>
          }
        >
          {form && (
            <div className="grid2">
              <Field
                label="Short code"
                name="short_code"
                error={act.error}
                hint="2–6 capital letters or digits"
              >
                <input
                  value={form.short_code}
                  onChange={(e) =>
                    set("short_code", e.target.value.toUpperCase())
                  }
                  maxLength={6}
                />
              </Field>
              <Field label="Name" name="name" error={act.error}>
                <input
                  value={form.name}
                  onChange={(e) => set("name", e.target.value)}
                />
              </Field>
              <Field label="Plan" name="plan_id" error={act.error}>
                <Select
                  value={form.plan_id}
                  onChange={(v) => set("plan_id", v)}
                  options={plans}
                  placeholder="Pick a plan"
                />
              </Field>
              <Field
                label="Employee limit"
                name="employee_limit"
                error={act.error}
              >
                <input
                  type="number"
                  min={1}
                  value={form.employee_limit}
                  onChange={(e) => set("employee_limit", e.target.value)}
                />
              </Field>
              <Field
                label="When over the limit"
                name="limit_behaviour"
                error={act.error}
              >
                <Select
                  value={form.limit_behaviour}
                  onChange={(v) => set("limit_behaviour", v)}
                  options={BEHAVIOURS}
                />
              </Field>
              <p className="muted small" style={{ gridColumn: "1 / -1", margin: "4px 0 0" }}>
                <b>Who to invite:</b> the person at the client who will run HRMS day to day, usually the owner or the HR head.
                They become the Org Admin and add everyone else (HR managers, branch managers) themselves. Use their own work email, not yours.
              </p>
              <Field
                label="First admin's name"
                name="admin_name"
                error={act.error}
              >
                <input
                  value={form.admin_name}
                  onChange={(e) => set("admin_name", e.target.value)}
                />
              </Field>
              <Field
                label="First admin's email"
                name="admin_email"
                error={act.error}
              >
                <input
                  type="email"
                  value={form.admin_email}
                  onChange={(e) => set("admin_email", e.target.value)}
                />
              </Field>
            </div>
          )}
          <ErrorBox error={act.error} fields={Object.keys(blank)} />
        </Modal>

        <Modal
          open={!!edit}
          title={`Edit ${edit?.name ?? ""}`}
          onClose={() => setEdit(null)}
          footer={
            <>
              <Button onClick={() => setEdit(null)}>Cancel</Button>
              <Button kind="main" disabled={act.busy} onClick={save}>
                Save
              </Button>
            </>
          }
        >
          {edit && (
            <div className="grid2">
              <Field label="Plan" name="plan_id" error={act.error}>
                <Select
                  value={edit.plan.id}
                  onChange={(v) =>
                    setEdit({ ...edit, plan: { ...edit.plan, id: v } })
                  }
                  options={plansFor(edit.plan)}
                />
              </Field>
              <Field
                label="Employee limit"
                name="employee_limit"
                error={act.error}
                hint={`${edit.employee_count} employees now`}
              >
                <input
                  type="number"
                  min={1}
                  value={edit.employee_limit}
                  onChange={(e) =>
                    setEdit({
                      ...edit,
                      employee_limit: e.target.value as unknown as number,
                    })
                  }
                />
              </Field>
              <Field
                label="When over the limit"
                name="limit_behaviour"
                error={act.error}
              >
                <Select
                  value={edit.limit_behaviour}
                  onChange={(v) => setEdit({ ...edit, limit_behaviour: v })}
                  options={BEHAVIOURS}
                />
              </Field>
            </div>
          )}
          <ErrorBox
            error={act.error}
            fields={["plan_id", "employee_limit", "limit_behaviour"]}
          />
        </Modal>

        <Modal
          open={!!invite}
          title={`Invitation for ${invite?.org ?? ""}`}
          onClose={() => setInvite(null)}
          footer={<Button kind="main" onClick={() => setInvite(null)}>Done</Button>}
        >
          {invite && (
            <div className="stack">
              <p style={{ margin: 0 }}>
                Send this link to <b>{invite.email}</b> by email or WhatsApp. It opens a sign-up page where they choose a password and add an authenticator app.
              </p>
              <div className="row" style={{ gap: 8 }}>
                <input readOnly value={invite.link} onFocus={(e) => e.target.select()} style={{ flex: 1, fontFamily: "monospace", fontSize: 12 }} />
                <Button icon="content_copy" onClick={() => navigator.clipboard?.writeText(invite.link).then(() => setCopied(true))}>
                  {copied ? "Copied" : "Copy"}
                </Button>
              </div>
              <p className="muted small" style={{ margin: 0 }}>
                Valid for 7 days and works once. Anyone with the link can claim the account, so send it only to that person. You can get a new link from the organisation&apos;s tile.
              </p>
            </div>
          )}
          <ErrorBox error={act.error} />
        </Modal>

        <ReasonDialog
          open={!!flip}
          title={`${flip?.state === "active" ? "Suspend" : "Reactivate"} ${flip?.name ?? ""}`}
          confirm={flip?.state === "active" ? "Suspend" : "Reactivate"}
          onClose={() => setFlip(null)}
          onConfirm={toggle}
          error={act.error}
          busy={act.busy}
        >
          {flip?.state === "active" && (
            <p className="muted">While suspended, its users can only view.</p>
          )}
        </ReasonDialog>
      </main>
    </div>
  );
}

/** Operator overview above the organisations list: totals, one tile per organisation, limits and plan mix. */
function VendorDashboard({ d, onLogIn, onInvite, entering }: {
  d?: Dash | null; onLogIn: (o: { id: string }) => void; onInvite: (o: { id: string; name: string }) => void; entering: string | null;
}) {
  const s = d?.summary;
  const used = s && s.licensed > 0 ? Math.round((d!.employees_total * 100) / s.licensed) : 0;
  const date = (t: string) => new Date(t).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  const planTotal = d?.plans.reduce((n, p) => n + Number(p.employees), 0) ?? 0;
  return (
    <div className="stack" style={{ marginBottom: 20 }}>
      <div className="grid3 kpis4">
        <Kpi l="Organisations" v={s?.orgs_total ?? 0} i="domain" loading={!d}
          sub={s ? `${s.orgs_active} active · ${s.orgs_suspended} suspended` : undefined} />
        <Kpi l="Employees" v={d?.employees_total ?? 0} i="group" loading={!d}
          sub={s ? `of ${s.licensed} licensed` : undefined} />
        <Kpi l="Capacity used" v={d ? `${used}%` : 0} i="paid" loading={!d} sub="across all plans" />
        <Kpi l="New this month" v={s?.orgs_new_this_month ?? 0} i="calendar_today" loading={!d} />
      </div>

      <div className="org-tiles">
        {(d?.orgs ?? []).map((o) => <OrgTile key={o.id} o={o} onLogIn={onLogIn} onInvite={onInvite} entering={entering} />)}
      </div>

      <div className="dash2">
        <Card title={`Near employee limit${d && d.limits.count ? ` · ${d.limits.count}` : ""}`}>
          {!d ? null : d.limits.items.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>No organisation is near its limit.</p>
          ) : (
            <div className="stack" style={{ gap: 14 }}>
              {d.limits.items.map((r) => (
                <div key={r.id} className="stack" style={{ gap: 6 }}>
                  <div className="spread">
                    <span><Code>{r.short_code}</Code> <b>{r.name}</b></span>
                    <span className={`pill ${r.pct >= 100 ? "bad" : "warn"}`}>{r.pct}%</span>
                  </div>
                  <div className={`meter ${r.pct >= 100 ? "bad" : "warn"}`}><span style={{ width: `${Math.min(100, r.pct)}%` }} /></div>
                  <span className="muted small">
                    {r.employees} of {r.limit} employees · when full: {BEHAVIOURS.find((b) => b.value === r.behaviour)?.label.toLowerCase() ?? r.behaviour}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card title="Plan mix">
          {!d ? null : d.plans.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>No active organisations yet.</p>
          ) : (
            <div className="stack" style={{ gap: 14 }}>
              {d.plans.map((p) => {
                const share = planTotal > 0 ? Math.round((Number(p.employees) * 100) / planTotal) : 0;
                return (
                  <div key={p.code} className="stack" style={{ gap: 6 }}>
                    <div className="spread">
                      <span><b>{p.name}</b> <span className="muted small">{p.code}</span></span>
                      <b className="small">{share}%</b>
                    </div>
                    <div className="meter"><span style={{ width: `${share}%` }} /></div>
                    <span className="muted small">{p.orgs} organisation{p.orgs === 1 ? "" : "s"} · {p.employees} employees</span>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      <Card title="Newest organisations" pad={false}>
        <Table fill={false} tools={false}
          rows={d?.recent}
          empty="No organisations yet."
          cols={[
            { h: "Org", c: (r) => <span><Code>{r.short_code}</Code> {r.name}</span> },
            { h: "Plan", c: (r) => r.plan },
            { h: "State", c: (r) => <Pill value={r.state} /> },
            { h: "Employees", right: true, c: (r) => r.employees },
            { h: "Added", c: (r) => date(r.created_at) },
          ]}
        />
      </Card>
    </div>
  );
}

/** "3 hours ago", "16 days ago"; null → "never". */
function ago(t: string | null) {
  if (!t) return "never";
  const m = Math.max(0, Math.round((Date.now() - new Date(t).getTime()) / 60000));
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"} ago`;
  return `${Math.round(h / 24)} days ago`;
}

/** One organisation at a glance: headcount against its limit, then activity. Counts only, no employee data. */
function OrgTile({ o, onLogIn, onInvite, entering }: {
  o: OrgTileData; onLogIn: (o: { id: string }) => void; onInvite: (o: { id: string; name: string }) => void; entering: string | null;
}) {
  const pct = o.limit > 0 ? Math.round((o.employees * 100) / o.limit) : 0;
  const tone = pct >= 100 ? "bad" : pct >= 90 ? "warn" : "ok";
  const staleDays = o.last_punch_at ? (Date.now() - new Date(o.last_punch_at).getTime()) / 86400000 : Infinity;
  const Stat = ({ l, v, sub, warn }: { l: string; v: React.ReactNode; sub?: React.ReactNode; warn?: boolean }) => (
    <div className="org-stat">
      <span className="muted small">{l}</span>
      <b className={warn ? "warn-text" : undefined}>{v}</b>
      {sub && <span className="muted small">{sub}</span>}
    </div>
  );
  return (
    <div className="card org-tile">
      <div className="spread" style={{ alignItems: "flex-start" }}>
        <div>
          <div className="row" style={{ gap: 8 }}><Code>{o.short_code}</Code> <Pill value={o.state} /></div>
          <h3 style={{ margin: "8px 0 0", fontSize: 17 }}>{o.name}</h3>
          <span className="muted small">{o.plan} plan</span>
        </div>
        {o.admins_invited > 0 && <span className="pill warn" title="The first admin has not accepted the invitation yet">Invite pending</span>}
      </div>
      <div>
        <div className="spread small"><span className="muted">Employees</span><span><b style={{ fontSize: 22 }}>{o.employees}</b> / {o.limit}</span></div>
        <div className={`meter ${tone}`} style={{ marginTop: 6 }}><span style={{ width: `${Math.min(100, pct)}%` }} /></div>
        <span className="muted small">{pct}% of the limit</span>
      </div>
      <div className="org-stats">
        <Stat l="Present yesterday" v={o.marked_yesterday > 0 ? o.present_yesterday : "—"}
          sub={o.marked_yesterday > 0 ? `of ${o.marked_yesterday} marked` : "no attendance yet"} />
        <Stat l="Last punch" v={ago(o.last_punch_at)} warn={staleDays > 2} sub={`${o.punches_7d} in 7 days`} />
        <Stat l="Devices online" v={o.devices > 0 ? `${o.devices_online} / ${o.devices}` : "—"} sub={o.devices > 0 ? undefined : "none registered"} />
        <Stat l="Active users" v={o.users_active} sub="can sign in" />
      </div>
      <div className="row" style={{ gap: 4, justifyContent: "flex-end", marginTop: "auto" }}>
        {o.admins_invited > 0 && <Button kind="link" icon="link" onClick={() => onInvite(o)}>Invite link</Button>}
        <Button kind="link" icon="login" disabled={entering !== null} onClick={() => onLogIn(o)}>{entering === o.id ? "Logging in…" : "Log in"}</Button>
      </div>
    </div>
  );
}
