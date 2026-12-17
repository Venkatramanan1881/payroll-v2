"use client";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { PageHead, TabTools, Tabs } from "@/components/ui";
import type { ListName } from "@/lib/lookups";
import { ItemsPage } from "../ItemsPage";

const LISTS: { value: ListName; label: string; noun: string }[] = [
  { value: "categories", label: "Categories", noun: "category" },
  { value: "employee-types", label: "Employee types", noun: "employee type" },
  { value: "exit-reasons", label: "Exit reasons", noun: "exit reason" },
];

export default function ListsPage() {
  return (
    <Suspense>
      <Lists />
    </Suspense>
  );
}

/** Opens on the list named in ?list= (Settings links straight to each one). */
function Lists() {
  const router = useRouter();
  const asked = useSearchParams().get("list");
  const [tab, setTabState] = useState<ListName>(LISTS.some((x) => x.value === asked) ? (asked as ListName) : "categories");
  const setTab = (t: ListName) => {
    setTabState(t);
    router.replace(`/org/lists?list=${t}`);
  };
  const l = LISTS.find((x) => x.value === tab)!;
  return (
    <>
      <PageHead title={l.label} />
      <TabTools className="filters list-tabs">
        <Tabs value={tab} onChange={setTab} tabs={LISTS} />
      </TabTools>
      <ItemsPage key={tab} path={`/org/lists/${tab}`} noun={l.noun} manage="org.lists.manage" />
    </>
  );
}
