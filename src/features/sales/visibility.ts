import { sql } from "drizzle-orm";
import type { SQLWrapper } from "drizzle-orm";
import type { CrmScope } from "@/features/crm/shared/types";

export function salesClientVisibility(scope: CrmScope, clientId: SQLWrapper) {
  if (scope.kind === "global" || !scope.convertedClientsOnly) return undefined;
  if (scope.kind === "owner") return sql`exists(select 1 from sales_converted_clients visible where visible.client_id=${clientId})`;
  if (!scope.departmentIds.length) return sql`false`;
  return sql`exists(select 1 from sales_converted_clients visible where visible.client_id=${clientId}
    and visible.department_id in (${sql.join(scope.departmentIds.map(id=>sql`${id}::uuid`),sql`, `)}))`;
}
