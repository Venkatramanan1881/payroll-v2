"use client";
import { PageHead } from "@/components/ui";
import { ImportPanel } from "../_import";

export default function RosterImport() {
  return (
    <>
      <PageHead title="Roster import" />
      <ImportPanel kind="roster" />
    </>
  );
}
