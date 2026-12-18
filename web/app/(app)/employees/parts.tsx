"use client";
import { useState } from "react";
import { Field, MultiSelect, Select } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useBranches, useContractors, useEmployeeOptions, useList, usePayrollGroups } from "@/lib/lookups";

// core EmployeeStatus (snake_case).
export const STATUSES = ["probation", "active", "notice", "long_leave", "absconding", "exited"];
export const statusOpts = STATUSES.map((s) => ({ value: s, label: s.replace(/_/g, " ") }));

export type Job = Record<string, string | string[] | null | undefined>;

/** Job fields every new joiner needs (backend employees.rs check_joiner); EM-02 can add more. */
export const JOB_REQUIRED = ["master_branch_id", "department_id", "category_id", "employee_type_id", "payroll_group_id"];

/** The ten job fields (Package 1 §2.2). `prefix` is how the server names errors: "job." on create/rejoin, "changes." on job changes. */
export function JobFields({ value, onChange, error, prefix, required = [] }: { value: Job; onChange: (k: string, v: string | string[] | null) => void; error?: ApiError | null; prefix: string; required?: string[] }) {
  const req = (k: string) => required.includes(k);
  const branches = useBranches();
  // EM-06: allowed branches are picked only when the organisation chooses them per employee.
  const em = useApi<{ groups: { EM: { allowed_branches?: string } } }>("/org/settings");
  const chosen = em.data?.groups.EM.allowed_branches === "chosen";
  const depts = useList("departments");
  const desigs = useList("designations");
  const cats = useList("categories");
  const types = useList("employee-types");
  const contractors = useContractors();
  const groups = usePayrollGroups();
  const [q, setQ] = useState("");
  const department = (value.department_id as string) || undefined;
  // Reporting manager: people in the chosen department; typing a name searches everyone.
  const managers = useEmployeeOptions(q, q.trim() ? undefined : { department_id: department });
  // Designation: those of the chosen department, plus those not tied to any department.
  const desigOptions = (desigs.data?.items ?? [])
    .filter((d) => !d.department_id || d.department_id === department)
    .map((d) => ({ value: d.id, label: d.name ?? d.id }));
  const pickDepartment = (v: string) => {
    onChange("department_id", v || null);
    const cur = (desigs.data?.items ?? []).find((d) => d.id === value.designation_id);
    if (cur?.department_id && cur.department_id !== v) onChange("designation_id", null);
  };
  const sel = (k: string, label: string, options: { value: string; label: string }[], optional = false) => (
    <Field label={label} name={prefix + k} error={error} required={req(k)}>
      <Select value={(value[k] as string) ?? ""} onChange={(v) => onChange(k, v || null)} options={options} placeholder={optional && !req(k) ? "— None —" : "Choose…"} />
    </Field>
  );
  return (
    <div className="form-grid">
      {sel("master_branch_id", "Master branch", branches.options)}
      {chosen && <Field label="Allowed branches" name={prefix + "allowed_branch_ids"} error={error}>
        <MultiSelect options={branches.options} value={(value.allowed_branch_ids as string[]) ?? []} onChange={(v) => onChange("allowed_branch_ids", v)} placeholder="Choose…" />
      </Field>}
      <Field label="Department" name={prefix + "department_id"} error={error} required={req("department_id")}>
        <Select value={department ?? ""} onChange={pickDepartment} options={depts.options} placeholder="Choose…" />
      </Field>
      <Field label="Designation" name={prefix + "designation_id"} error={error} required={req("designation_id")}>
        <Select value={(value.designation_id as string) ?? ""} onChange={(v) => onChange("designation_id", v || null)} options={desigOptions}
          placeholder={!department ? "Choose a department first" : req("designation_id") ? "Choose…" : "— None —"} />
      </Field>
      {sel("category_id", "Category", cats.options)}
      {sel("employee_type_id", "Employee type", types.options)}
      {sel("contractor_id", "Contractor", contractors.options, true)}
      {sel("payroll_group_id", "Payroll group", groups.options)}
      <Field label="Reporting manager" name={prefix + "reporting_manager_id"} error={error} required={req("reporting_manager_id")}
        hint={department ? "Shows this department. Type a name to search everyone." : undefined}>
        <Select
          value={(value.reporting_manager_id as string) ?? ""}
          onChange={(v) => onChange("reporting_manager_id", v || null)}
          options={managers.options}
          onSearch={setQ}
          placeholder={req("reporting_manager_id") ? "Choose…" : "— None —"}
        />
      </Field>
      <Field label="Enrolment ID" name={prefix + "enrolment_id"} error={error} required={req("enrolment_id")}>
        <input placeholder="Biometric device ID" value={(value.enrolment_id as string) ?? ""} onChange={(e) => onChange("enrolment_id", e.target.value || null)} />
      </Field>
    </div>
  );
}

/** Job doc (as returned by GET /employees/{id}) → job field ids. */
export function jobIds(job: any): Job {
  if (!job) return {};
  return {
    master_branch_id: job.master_branch?.id,
    allowed_branch_ids: (job.allowed_branches ?? []).map((b: any) => b.id),
    department_id: job.department?.id,
    designation_id: job.designation?.id ?? null,
    category_id: job.category?.id,
    employee_type_id: job.employee_type?.id,
    contractor_id: job.contractor?.id ?? null,
    reporting_manager_id: job.reporting_manager?.id ?? null,
    payroll_group_id: job.payroll_group?.id,
    enrolment_id: job.enrolment_id ?? null,
  };
}

export const named = (x: any) => (x ? [x.short_code ?? x.code ?? x.employee_code, x.name ?? x.full_name].filter(Boolean).join(" · ") : "—");
