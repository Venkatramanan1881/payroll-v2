"use client";
import { PageHead } from "@/components/ui";
import { ManualChanges } from "./ManualChanges";

// Reached from search; the Daily review's "Manual changes" filter shows the same for one day.
export default function ManualAttendance() {
  return (
    <>
      <PageHead title="Manual attendance" sub="Every change made by hand: manual entries, punch overrides, punch corrections and day corrections." />
      <ManualChanges />
    </>
  );
}
