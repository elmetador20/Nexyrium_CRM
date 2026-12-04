import {sql} from "drizzle-orm";
import {db} from "@/db";

// A durable dedupe key ties each reminder to its deadline, including reschedules.
export async function runReminders(){
  await db.execute(sql`
    with due(kind,resource,id,recipient,deadline,title) as (
      select 'task.due','task',id,assignee_id,due_date::text,'Task due for completion' from tasks
        where archived_at is null and status not in ('done','canceled') and due_date <= (now() at time zone 'Asia/Kolkata')::date
      union all select 'lead.follow_up','lead',id,owner_id,next_action_at::text,'Lead follow-up due' from leads
        where archived_at is null and status not in ('won','lost') and next_action_at<=now()
      union all select 'invoice.overdue','invoice',id,owner_id,due_date::text,'Invoice payment overdue' from invoices
        where status in ('issued','partially_paid','overdue') and due_date < (now() at time zone 'Asia/Kolkata')::date
    )
    insert into notifications(recipient_user_id,type,title,body,resource_type,resource_id,dedupe_key,metadata)
    select u.id,kind,title,'Open the record to check its current status.',resource,id_key,
      concat_ws(':',kind,id_key,recipient,deadline),'{}'::jsonb from
      (select kind,resource,id as id_key,recipient,deadline,title from due) d join users u on u.id=recipient and u.is_active
    where not exists(select 1 from people_profiles p where p.user_id=u.id and p.employment_status='terminated')
    on conflict(dedupe_key) do nothing
  `);
  await db.execute(sql`
    insert into notifications(recipient_user_id,type,title,body,resource_type,dedupe_key,metadata)
    select u.id,'targets.digest','Monthly target progress',
      concat('Review ',count(distinct t.id),' current department target(s) and achieved totals.'),'target',
      concat('targets-digest:',u.id,':',(now() at time zone 'Asia/Kolkata')::date),'{}'::jsonb
    from department_targets t join users u on u.is_active and exists
      (select 1 from user_roles ur join roles r on r.id=ur.role_id where ur.user_id=u.id and
      (r.slug in ('owner_admin','founder') or (r.slug='department_lead' and exists
      (select 1 from user_departments ud where ud.user_id=u.id and ud.department_id=t.department_id))))
    where (now() at time zone 'Asia/Kolkata')::date between t.period_start and t.period_end
      and extract(hour from now() at time zone 'Asia/Kolkata')>=9
      and not exists(select 1 from people_profiles p where p.user_id=u.id and p.employment_status='terminated')
    group by u.id on conflict(dedupe_key) do nothing
  `);
  const setup = await db.execute(sql`select to_regclass('sales_auto_assignments') as installed`);
  if (!setup.rows[0]?.installed) return;
  await db.execute(sql`
    with assignments as (
      select lead_id,rep_id,assigned_at from sales_auto_assignments
      union all select lead_id,rep_id,assigned_at from sales_assignment_history
      where assigned_at >= (select activated_at from sales_activation where singleton)
    ), latest as (
      select distinct on (lead_id) lead_id,rep_id,assigned_at from assignments order by lead_id,assigned_at desc
    ), pending as (
      select l.id,l.department_id,l.owner_id,l.next_action_at,l.status,a.assigned_at,m.manager_id
      from latest a join leads l on l.id=a.lead_id and l.owner_id=a.rep_id
      join sales_memberships m on m.rep_id=l.owner_id
      where l.archived_at is null and l.status not in ('won','lost')
    ), due as (
      select id,owner_id recipient,'lead.first_contact' event,'First contact due' title,assigned_at deadline
      from pending where status='new' and assigned_at<=now()-interval '1 day'
      union all select p.id,p.manager_id,'lead.escalation','Team follow-up overdue',p.next_action_at
      from pending p where p.next_action_at<=now()-interval '1 day'
      and exists(select 1 from user_departments ud where ud.user_id=p.manager_id and ud.department_id=p.department_id)
      and exists(select 1 from user_roles ur join roles r on r.id=ur.role_id where ur.user_id=p.manager_id and r.slug='sales_manager')
    )
    insert into notifications(recipient_user_id,type,title,body,resource_type,resource_id,dedupe_key,metadata)
    select u.id,d.event,d.title,'Open the lead to review its current status.','lead',d.id,
      concat_ws(':',d.event,d.id,u.id,extract(epoch from d.deadline)),'{}'::jsonb
    from due d join users u on u.id=d.recipient and u.is_active
    where not exists(select 1 from people_profiles p where p.user_id=u.id and p.employment_status='terminated')
    on conflict(dedupe_key) do nothing
  `);
}
