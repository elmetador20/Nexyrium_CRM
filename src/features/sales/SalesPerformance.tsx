import { salesLeadVisible } from "./lead-privacy";
import { BatchAssignment } from "./BatchAssignment";
import { inventoryTotals } from "./inventory";
import { OverviewBoard, type Rep } from "./OverviewBoard";
import { SalesCollections, readSalesCollections } from "./SalesCollections";
import { sql } from "drizzle-orm";
import {db} from "@/db";
import {requirePageActor} from "@/lib/authorization/server";
import {salesAccess} from "./access";
import {setRouting,setGoal,setSupervisor} from "./operations-actions";

type Row={id:string;name:string};
function Options({rows,name,label}:{rows:Row[];name:string;label:string}) {
  return <label>{label}<select name={name} className="input" required defaultValue=""><option disabled value="">Choose {label.toLowerCase()}</option>{rows.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>;
}
export async function SalesPerformance({month,department}:{month:string;department?:string}) {
  const actor=await requirePageActor(), access=salesAccess(actor.roles);
  if(!access.manage) return null;
  const scope=access.founder ? sql`true` : sql`exists(select 1 from user_departments ud where ud.user_id=${actor.userId} and ud.department_id=d.id)`;
  const deps=(await db.execute<Row>(sql`select id,name from departments d where ${scope} order by name`)).rows;
  if(!deps.length) return <section className="panel"><h1>Sales Overview</h1><p>No sales departments are configured for this account.</p></section>;
  const reps=(await db.execute<Row>(sql`select distinct u.id,coalesce(u.name,u.email) name from sales_memberships m join users u on u.id=m.rep_id
    join user_departments md on md.user_id=m.manager_id join departments d on d.id=md.department_id where u.is_active and ${scope} order by name`)).rows;
  const stats=(await db.execute<Rep>(sql`
    select m.rep_id,d.id department_id,coalesce(u.name,u.email) name,d.name department,coalesce(r.weight,0) weight,to_jsonb(r)->>'daily_limit' daily_limit,l.assigned,l.qualified,l.overdue,c.wins,c.value,
    g.count_goal,g.value_goal from sales_memberships m join users u on u.id=m.rep_id
    join user_departments md on md.user_id=m.manager_id join departments d on d.id=md.department_id
    left join sales_routing r on r.rep_id=m.rep_id and r.department_id=d.id
    cross join lateral(select count(*) assigned,count(*) filter(where status='qualified') qualified,count(*) filter(where next_action_at<now() and status not in ('won','lost')) overdue
      from leads where owner_id=m.rep_id and department_id=d.id and archived_at is null and ${access.founder?sql`true`:salesLeadVisible(sql`leads.id`,sql`leads.department_id`)}) l
    cross join lateral(select count(*) wins,coalesce(sum(c.won_value) filter(where c.currency='INR'),0) value from sales_closings c
      join deals deal on deal.id=c.deal_id where c.rep_id=m.rep_id and deal.department_id=d.id
      and (${access.founder} or exists(select 1 from sales_converted_clients visible where visible.client_id=deal.client_id and visible.department_id=d.id))
      and timezone('Asia/Kolkata',c.closed_at)>=${month}::date and timezone('Asia/Kolkata',c.closed_at)<${month}::date+interval '1 month') c
    cross join lateral(select max(goal) filter(where metric='won_count') count_goal,max(goal) filter(where metric='won_inr') value_goal
      from sales_monthly_goals where month_start=${month}::date and rep_id=m.rep_id and department_id=d.id) g
    where ${scope} order by d.name,name`)).rows;
  const leaders=access.founder?(await db.execute<Row & {slug:string}>(sql`select u.id,coalesce(u.name,u.email) name,r.slug from users u join user_roles ur on ur.user_id=u.id join roles r on r.id=ur.role_id where u.is_active and r.slug in ('sales_head','sales_manager') order by name`)).rows:[];
  const [totals,inventory] = await Promise.all([readSalesCollections(month,deps),inventoryTotals(month)]);
  return <section className="space-y-4">
    <OverviewBoard initialDepartment={deps.some(d=>d.id===department)?department:""} inventory={inventory} month={month} departments={deps} reps={stats} totals={totals}/>
    <details className="panel"><summary>Contract balances and collection targets</summary>
      <SalesCollections month={month} departments={deps} reps={reps} rows={totals}/>
    </details>
    <details id="sales-targets" className="panel"><summary>Set monthly targets</summary>
    <form action={setGoal} className="my-3 grid gap-2 sm:grid-cols-3"><Options rows={deps} label="Department" name="department"/><Options rows={reps} label="Salesperson" name="rep"/><label>Month<input className="input" type="month" name="month" defaultValue={month.slice(0,7)} required/></label>
    <label>Measure<select className="input" name="metric"><option value="won_count">Deals won</option><option value="won_inr">Won deal value (₹)</option></select></label><label>Target<input className="input" name="goal" type="number" min="0.01" step="0.01" required/></label><button className="button-secondary">Save target</button></form>
    </details><details id="sales-routing" className="panel"><summary>Lead distribution settings</summary><div className="sx-routing">{stats.map(row=>{const weight=stats.filter(r=>r.department_id===row.department_id).reduce((n,r)=>n+r.weight,0);return <article key={row.rep_id+row.department_id}><strong>{row.name}</strong><small>{row.department}</small><p>{row.weight>0?"Enabled":"Paused"} · Weight {row.weight} · {weight?Math.round(100*row.weight/weight):0}% configured share</p><small>Daily limit {row.daily_limit??"unlimited"} · {row.assigned} assigned</small></article>;})}</div><form action={setRouting} className="grid gap-2 sm:grid-cols-3"><Options rows={deps} label="Department" name="department"/><Options rows={reps} label="Salesperson" name="rep"/><label>Share of incoming leads<input className="input" type="number" min="0" max="10" name="weight" defaultValue="1" required/></label>{[["daily","Daily auto-assignments"],["untouched","Uncontacted leads"],["open","Open leads"]].map(([key,label])=><label key={key}>{label} limit<input className="input" type="number" min="0" name={key} placeholder="Unlimited"/></label>)}<p className="text-sm">Limits apply per salesperson and department. Blank limits are unlimited. Equal weights split leads evenly. Use 2 for a double share or 0 to pause.</p><button className="button-secondary">Save distribution</button></form></details>
    <BatchAssignment departments={deps} reps={reps}/>
    {access.founder && <details className="panel"><summary>Reporting hierarchy</summary><form action={setSupervisor} className="grid gap-2 sm:grid-cols-3"><Options name="manager" label="Manager" rows={leaders.filter(r=>r.slug==="sales_manager")}/><Options name="head" label="Sales head" rows={leaders.filter(r=>r.slug==="sales_head")}/><button className="button-secondary">Save reporting line</button></form></details>}</section>;
}
