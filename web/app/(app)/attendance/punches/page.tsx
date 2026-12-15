"use client";
import { PageHead } from "@/components/ui";
import { PunchList } from "./PunchList";

export default function Punches() {
  return (
    <>
      <PageHead title="Punches" />
      <PunchList />
    </>
  );
}
