"use client";
import { PageHead } from "@/components/ui";
import { PermissionsView } from "../../attendance/permissions/Permissions";

// Permissions used in a month: automatic within the policy set's limits, given in the Daily review, or added on
// the employee's behalf.
export default function PermissionsPage() {
  return (
    <>
      <PageHead title="Permissions" />
      <PermissionsView />
    </>
  );
}
