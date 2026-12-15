"use client";
import { PageHead } from "@/components/ui";
import { useEmployeeCounts } from "@/lib/employees";
import { ItemsPage } from "../ItemsPage";

export default function Designations() {
  const counts = useEmployeeCounts("designation");
  return (
    <>
      <PageHead title="Designations" />
      <ItemsPage path="/org/lists/designations" noun="designation" manage="org.lists.manage" hideCode
        columns={[{ h: "Employees", c: (i) => (counts ? counts.get(i.id) ?? 0 : "…") }]} />
    </>
  );
}
