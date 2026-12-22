"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, ErrorBox, Field, Modal, PageHead, PhoneInput, Select } from "@/components/ui";
import { printPinSlips } from "@/lib/pin-slips";
import { api } from "@/lib/api";
import { today, useAction, useApi, useCan } from "@/lib/hooks";
import { JoinerCredit, joinsMidPeriod } from "@/components/JoinerCredit";
import { Job, JOB_REQUIRED, JobFields } from "../parts";
import { DateInput } from "@/components/DateTime";

const blank = (o: Record<string, any>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== "" && v != null));

// E5. The server takes portal access only after the employee exists, so "Give portal access" grants it straight
// after the create succeeds and shows the temporary PIN before the new record opens.
export default function NewEmployee() {
  const router = useRouter();
  const act = useAction();
  const settings = useApi<{ groups: { EM: { employee_code_mode: string; mandatory_fields?: string[] }; OR?: { leave_year_start_month?: number } } }>("/org/settings");
  const can = useCan();
  // LM-04: credited leave types, for the joiner pop-up after saving.
  const leaveTypes = useApi<{ items: { code: string; name: string; credit_method: string; paid: boolean }[] }>(can("leave.manage") ? "/leave/types" : null, { state: "active" });
  const credited = (leaveTypes.data?.items ?? []).filter((t) => t.paid && t.credit_method !== "none");
  const [joiner, setJoiner] = useState<{ id: string } | null>(null);
  const manual = settings.data?.groups.EM.employee_code_mode === "manual";
  // Always required, plus what EM-02 makes mandatory. Marked with * on the form.
  const extra = settings.data?.groups.EM.mandatory_fields ?? [];
  const must = (k: string) => ["full_name", "mobile", "joining_date", "initial_status", ...JOB_REQUIRED, ...extra].includes(k);
  const [p, setP] = useState<Record<string, string>>({});
  const [e, setE] = useState({ employee_code: "", joining_date: today(), probation_end_date: "", initial_status: "active" });
  const [job, setJob] = useState<Job>({});
  const [opening, setOpening] = useState(false);
  const canPortal = can("employee.pin.issue");
  // BR-EM-34: portal access needs an email, so it is off until HR ticks it (most shop staff have no email).
  const [portal, setPortal] = useState(false);
  const [needEmail, setNeedEmail] = useState(false);
  type Made = { id: string; employee_code: string; full_name: string; master_branch?: any };
  const [pin, setPin] = useState<{ e: Made; pin?: string; expires_at?: string; why?: string; emailed?: boolean; email?: string } | null>(null);
  // After the PIN (if any): the joiner pop-up for mid-period joiners, else the new record.
  const next = (r: Made) => {
    // A mid-month or mid-year joiner: ask HR how much leave the first stretch gets before opening the record.
    if (credited.length && joinsMidPeriod(e.joining_date, settings.data?.groups.OR?.leave_year_start_month ?? 1)) return setJoiner({ id: r.id });
    setOpening(true);
    router.push(`/employees/${r.id}`);
  };
  const pf = (k: string) => ({ value: p[k] ?? "", onChange: (ev: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setP({ ...p, [k]: ev.target.value }) });

  const save = () => {
    if (canPortal && portal && !(p.email ?? "").trim()) return setNeedEmail(true);
    setNeedEmail(false);
    return act
      .run(() =>
        api("/employees", {
          body: {
            ...blank({ ...e, employee_code: manual ? e.employee_code : "" }),
            personal: blank(p),
            job: blank(job),
          },
        }),
      )
      .then(async (r: Made | undefined) => {
        if (!r) return;
        if (!(canPortal && portal)) return next(r);
        // The employee is saved either way; a refused grant is shown, and can be retried on the Portal & sign-in tab.
        setOpening(true);
        try {
          const g = await api<{ temporary_pin: string | null; expires_at: string | null; emailed: boolean; delivery: string }>(`/employees/${r.id}/portal-access`, { body: { send_email: false } });
          if (g.delivery === "link") setPin({ e: r, emailed: g.emailed, email: (p.email ?? "").trim() });
          else setPin({ e: r, pin: g.temporary_pin!, expires_at: g.expires_at! });
        } catch (x: any) {
          setPin({ e: r, why: x?.detail ?? x?.title ?? x?.message ?? "Failed" });
        }
        setOpening(false);
      });
  };

  const err = act.error;
  // Stays on until the new employee page opens, so the button never looks idle in between.
  const working = act.busy || opening;
  const go = (r: Made) => (setPin(null), next(r));
  const until = pin?.expires_at ? new Date(pin.expires_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "";
  return (
    <>
      <Modal
        center
        open={!!pin}
        title={pin?.pin ? "Employee created · temporary PIN" : "Employee created"}
        onClose={() => pin && go(pin.e)}
        footer={pin && (
          <>
            {pin.pin && <Button icon="print" onClick={() => printPinSlips([{ ...pin.e, pin: pin.pin! }], until)}>Print slip</Button>}
            <Button kind="main" onClick={() => go(pin.e)}>Continue</Button>
          </>
        )}
      >
        {pin?.pin && (
          <div className="stack">
            <p style={{ margin: 0 }}>
              {pin.e.full_name} (code {pin.e.employee_code}) can now sign in to the employee portal and app with <b>Employee code</b> and this PIN, then choose their own.
              It is shown only now and is not stored: note it or print the slip. Valid until {until}.
            </p>
            <div style={{ fontSize: 32, letterSpacing: 6, fontFamily: "monospace" }}>{pin.pin}</div>
          </div>
        )}
        {pin?.email && (
          <p style={{ margin: 0 }}>
            {pin.emailed
              ? <>{pin.e.full_name} (code {pin.e.employee_code}) has portal access. A sign-in email is on its way to <b>{pin.email}</b>: they open the link and choose their own PIN.</>
              : <>{pin.e.full_name} has portal access, but the sign-in email could not be sent just now. Use <b>Send sign-in email</b> on the employee&apos;s page in a few minutes.</>}
          </p>
        )}
        {pin?.why && (
          <p style={{ margin: 0 }}>
            The employee is saved, but portal access was not given: {pin.why}. You can give it from the employee&apos;s Portal &amp; sign-in tab.
          </p>
        )}
      </Modal>
      {joiner && (
        <JoinerCredit
          employeeId={joiner.id}
          name={p.full_name ?? "The new employee"}
          joining={e.joining_date}
          types={credited}
          onDone={() => (setOpening(true), router.push(`/employees/${joiner.id}`))}
        />
      )}
      <PageHead title="New employee">
        <Button onClick={() => router.back()}>Cancel</Button>
        <Button kind="main" icon={working ? "progress_activity" : "person_add"} className={working ? "busy" : ""} onClick={save} disabled={working}>
          {working ? "Creating…" : "Create employee"}
        </Button>
      </PageHead>
      <ErrorBox error={err} fields={err?.errors.map((x) => x.field).filter((f) => f.startsWith("personal.") || f.startsWith("job.") || f in e)} />
      <div className="card form-card">
        <Section title="Basic information" desc="Who the employee is. The employee code is given automatically unless your settings say otherwise.">
          {manual && (
            <Field label="Employee code" name="employee_code" error={err} required>
              <input value={e.employee_code} onChange={(x) => setE({ ...e, employee_code: x.target.value })} />
            </Field>
          )}
          <Field label="Full name" name="personal.full_name" error={err} required={must("full_name")}>
            <input {...pf("full_name")} placeholder="As on ID proof" />
          </Field>
          <Field label="Mobile" name="personal.mobile" error={err} required={must("mobile")}>
            <PhoneInput value={p.mobile} onChange={(v) => setP({ ...p, mobile: v })} />
          </Field>
          <Field label="Date of birth" name="personal.date_of_birth" error={err} required={must("date_of_birth")}>
            <DateInput value={p.date_of_birth ?? ""} onChange={(e) => setP({ ...p, date_of_birth: e.target.value })} />
          </Field>
          <Field label="Gender" name="personal.gender" error={err} required={must("gender")}>
            <Select value={p.gender} onChange={(v) => setP({ ...p, gender: v })} options={["female", "male", "other"].map((g) => ({ value: g, label: g }))} placeholder="Choose…" />
          </Field>
        </Section>
        <Section title="Contact & address" desc="How to reach the employee, and who to call in an emergency.">
          <Field label="Email" name="personal.email" error={err} required={must("email") || (canPortal && portal)}>
            <input type="email" {...pf("email")} placeholder="name@example.com" />
          </Field>
          <Field label="Emergency contact name" name="personal.emergency_contact_name" error={err} required={must("emergency_contact_name")}>
            <input {...pf("emergency_contact_name")} />
          </Field>
          <Field label="Emergency contact phone" name="personal.emergency_contact_phone" error={err} required={must("emergency_contact_phone")}>
            <PhoneInput value={p.emergency_contact_phone} onChange={(v) => setP({ ...p, emergency_contact_phone: v })} />
          </Field>
          <Field label="Address" name="personal.address" error={err} wide required={must("address")}>
            <textarea rows={3} {...pf("address")} placeholder="House, street, city, PIN" />
          </Field>
        </Section>
        <Section title="Employment" desc="When the employee starts. Probation uses the default length unless you set an end date.">
          <Field label="Joining date" name="joining_date" error={err} required>
            <DateInput value={e.joining_date} onChange={(x) => setE({ ...e, joining_date: x.target.value })} />
          </Field>
          <Field label="Initial status" name="initial_status" error={err} required>
            <Select value={e.initial_status} onChange={(v) => setE({ ...e, initial_status: v })} options={[{ value: "active", label: "Active" }, { value: "probation", label: "Probation" }]} />
          </Field>
          {e.initial_status === "probation" && (
            <Field label="Probation end date" name="probation_end_date" error={err} required={must("probation_end_date")}>
              <DateInput value={e.probation_end_date} onChange={(x) => setE({ ...e, probation_end_date: x.target.value })} />
            </Field>
          )}
        </Section>
        <Section title="Job & organisation" desc="Where the employee works, who they report to and how they are paid.">
          <JobFields value={job} onChange={(k, v) => setJob((j) => ({ ...j, [k]: v }))} error={err} prefix="job." required={[...JOB_REQUIRED, ...extra]} />
        </Section>
        {canPortal && (
          <Section title="Employee portal" desc="Lets the employee sign in to the employee portal and app. Portal access needs an email.">
            <label className="check" style={{ gridColumn: "1 / -1" }}>
              <input type="checkbox" checked={portal} onChange={(x) => { setPortal(x.target.checked); setNeedEmail(false); }} />
              Give portal access: the employee is emailed a sign-in link after saving
            </label>
            {needEmail && <div className="note" style={{ gridColumn: "1 / -1" }}>Add the employee&apos;s email above, or untick portal access.</div>}
          </Section>
        )}
        <div className="form-foot">
          <span className="muted small">
            Fields marked <b className="req">*</b> are required.
          </span>
          <div className="row">
            <Button onClick={() => router.back()}>Cancel</Button>
            <Button kind="main" icon={working ? "progress_activity" : "person_add"} className={working ? "busy" : ""} onClick={save} disabled={working}>
              {working ? "Creating…" : "Create employee"}
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}

/** One form section: title and help on the left, a 3-column field grid on the right. */
function Section({ title, desc, children }: { title: string; desc: string; children: React.ReactNode }) {
  return (
    <section className="form-sec">
      <div className="form-sec-head">
        <h3>{title}</h3>
        <p className="muted">{desc}</p>
      </div>
      <div className="form-grid">{children}</div>
    </section>
  );
}
