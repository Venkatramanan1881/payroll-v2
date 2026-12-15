import { redirect } from "next/navigation";

// Optional holiday picks moved to a tab of Holiday calendars; old links land there.
export default function OptionalHolidayPicks() {
  redirect("/attendance/holidays?tab=picks");
}
