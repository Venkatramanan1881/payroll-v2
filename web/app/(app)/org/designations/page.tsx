"use client";
import { PageHead } from "@/components/ui";
import { useEmployeeCounts } from "@/lib/employees";
import { useList } from "@/lib/lookups";
import { ItemsPage } from "../ItemsPage";

export default function Designations() {
  const counts = useEmployeeCounts("designation");
  const depts = useList("departments");
  return (
    <>
      <PageHead title="Designations" />
      <ItemsPage path="/org/lists/designations" noun="designation" manage="org.lists.manage" hideCode
        extra={[{
          key: "department_id", label: "Department", options: depts.options, blank: "All departments",
          hint: "The employee form offers this designation only for this department. Leave blank to offer it for every department.",
        }]}
        columns={[{ h: "Employees", c: (i) => (counts ? counts.get(i.id) ?? 0 : "…") }]} />
    </>
  );
}
