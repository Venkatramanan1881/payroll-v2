import { redirect } from "next/navigation";

// Permissions moved to Leave & holidays; old links land there.
export default function Permissions() {
  redirect("/leave/permissions");
}
