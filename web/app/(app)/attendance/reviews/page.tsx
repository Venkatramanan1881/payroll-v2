"use client";
import { PageHead } from "@/components/ui";
import { ReviewList } from "./ReviewList";

export default function PunchReviews() {
  return (
    <>
      <PageHead title="Punch reviews" />
      <ReviewList />
    </>
  );
}
