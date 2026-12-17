"use client";
import { PageHead } from "@/components/ui";
import { useEmployeeCounts } from "@/lib/employees";
import { ItemsPage } from "../ItemsPage";

export default function Departments() {
  const counts = useEmployeeCounts("department");
  return (
    <>
      <PageHead title="Departments" />
      <ItemsPage path="/org/lists/departments" noun="department" manage="org.lists.manage" hideCode
        columns={[{ h: "Employees", c: (i) => (counts ? counts.get(i.id) ?? 0 : "…") }]} />
    </>
  );
}
