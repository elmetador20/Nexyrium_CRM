import { sql } from "drizzle-orm";
import { salesLeadVisible } from "./lead-privacy";
export function inventoryRelation(month:string,userId:string,founder:boolean) {
  const start=new Date(month+"T00:00:00+05:30").toISOString();
  const next=new Date(month+"T00:00:00Z");
  next.setUTCMonth(next.getUTCMonth()+1,1);
  const end=new Date(next.toISOString().slice(0,10)+"T00:00:00+05:30").toISOString();
  const scope=founder?sql`true`:sql`exists(select 1 from user_departments ud where ud.user_id=${userId} and ud.department_id=l.department_id)`;
  const visibleToSales = salesLeadVisible(sql`l.id`, sql`l.department_id`);
  return sql`with inventory as (
    select l.id,l.contact_name,l.department_id,l.status,l.source,l.created_at,
      l.created_at >= ${start} and l.created_at < ${end} fresh,
      case when l.department_id is null then 'review'
      when l.owner_id is null then case when l.converted_at is null and l.status not in ('won','lost') and ${founder ? visibleToSales : sql`true`} then 'unassigned' else 'review' end
      when not u.is_active or p.employment_status in ('terminated','on_leave') then 'review'
      when exists(select 1 from user_roles ur join roles r on r.id=ur.role_id where ur.user_id=u.id and r.slug in ('founder','owner_admin')) then 'internal'
      when exists(select 1 from user_roles ur join roles r on r.id=ur.role_id where ur.user_id=u.id and r.slug in ('sales','sales_rep')) then
        case when exists(select 1 from sales_memberships m join user_departments md on md.user_id=m.manager_id
          where m.rep_id=u.id and md.department_id=l.department_id)
          and (not exists(select 1 from user_departments rd where rd.user_id=u.id) or
          exists(select 1 from user_departments rd where rd.user_id=u.id and rd.department_id=l.department_id)) then 'assigned' else 'review' end
      else 'internal' end bucket
    from leads l left join users u on u.id=l.owner_id left join people_profiles p on p.user_id=u.id
    where l.archived_at is null and ${scope} and ${founder?sql`true`:visibleToSales}
  )`;
}

