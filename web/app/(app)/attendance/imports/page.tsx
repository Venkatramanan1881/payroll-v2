"use client";
import { PageHead } from "@/components/ui";
import { ImportPanel } from "../_import";

// Attendance import: the device's punch report (or a punch CSV). The roster import is under Shifts & roster.
export default function AttendanceImport() {
  return (
    <>
      <PageHead title="Attendance import" />
      <ImportPanel kind="punch" />
    </>
  );
}
