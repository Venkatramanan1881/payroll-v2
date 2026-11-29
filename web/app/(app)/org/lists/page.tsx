"use client";
import { useState } from "react";
import { PageHead, TabTools, Tabs } from "@/components/ui";
import type { ListName } from "@/lib/lookups";
import { ItemsPage } from "../ItemsPage";

const LISTS: { value: ListName; label: string; noun: string }[] = [
  { value: "departments", label: "Departments", noun: "department" },
  { value: "designations", label: "Designations", noun: "designation" },
  { value: "categories", label: "Categories", noun: "category" },
  { value: "employee-types", label: "Employee types", noun: "employee type" },
  { value: "exit-reasons", label: "Exit reasons", noun: "exit reason" },
];

export default function Lists() {
  const [tab, setTab] = useState<ListName>("departments");
  const l = LISTS.find((x) => x.value === tab)!;
  return (
    <>
      <PageHead title="Departments & lists" />
      <TabTools className="filters list-tabs">
        <Tabs value={tab} onChange={setTab} tabs={LISTS} />
      </TabTools>
      <ItemsPage key={tab} path={`/org/lists/${tab}`} noun={l.noun} manage="org.lists.manage" />
    </>
  );
}
