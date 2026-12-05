import { sql } from "drizzle-orm";
import type { SQLWrapper } from "drizzle-orm";

// A lead may predate sales activation. Only links to a private client restrict it.
export function salesLeadVisible(id:SQLWrapper, department:SQLWrapper) {
  return sql`not exists(select 1 from client_leads cl where cl.lead_id=${id} and not exists(
    select 1 from sales_converted_clients v where v.client_id=cl.client_id and v.department_id=${department}))
    and not exists(select 1 from deals linked where linked.lead_id=${id} and linked.client_id is not null and not exists(
    select 1 from sales_converted_clients v where v.client_id=linked.client_id and v.department_id=${department}))`;
}

export function availableForAssignment() {
  return sql`leads.owner_id is null and leads.department_id is not null and leads.archived_at is null
    and leads.converted_at is null and leads.status not in ('won','lost')
    and ${salesLeadVisible(sql`leads.id`,sql`leads.department_id`)}`;
}