import { redirect } from "next/navigation";
import { can } from "@/lib/access/access";
import { getServerAccess, getServerSession } from "@/lib/server-session";
import Production from "./Production";

export default async function Page() {
  if (!(await getServerSession()).user) redirect("/login?redirectedFrom=/printers/automation/produktion");
  if (!can(await getServerAccess(), "ressort.admin")) return <h1>Admin-Zugriff erforderlich</h1>;
  return <Production />;
}
