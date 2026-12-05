import Link from "next/link";
import { SalesWorkspace } from "@/features/sales/SalesWorkspace";
import { salesAccess } from "@/features/sales/access";
import { requirePageActor, requirePagePermission } from "@/lib/authorization/server";
import { PERMISSIONS } from "@/lib/authorization/permissions";
import { reportsService } from "../server";
import { DashboardReportView } from "./DashboardReportView";

export async function OverviewPage({searchParams}: {searchParams: Promise<Record<string,string|string[]|undefined>>}) {
  const viewer = await requirePageActor();
  const access = salesAccess(viewer.roles);
  const params = await searchParams;
  if ((access.manage && params.view === "sales") || (!access.founder && (access.manage || access.rep))) return <SalesWorkspace department={typeof params.department === "string" ? params.department : undefined} month={typeof params.month === "string" ? params.month : undefined}/>;
  const actor = await requirePagePermission(PERMISSIONS.REPORTS_READ);
  const data = await reportsService.dashboard(actor,params);
  return <>{access.founder && <Link className="button-secondary mb-4" href="/dashboard?view=sales">Sales management</Link>}<DashboardReportView data={data}/></>;
}
