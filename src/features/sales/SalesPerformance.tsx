import { SalesCollections } from "./SalesCollections";
import { sql } from "drizzle-orm";
import {db} from "@/db";
import {requirePageActor} from "@/lib/authorization/server";
import {salesAccess} from "./access";
import {setRouting,setGoal,setSupervisor} from "./operations-actions";

type Row={id:string;name:string};
function Options({rows,name,label}:{rows:Row[];name:string;label:string}) {
  return <label>{label}<select name={name} className="input" required defaultValue=""><option disabled value="">Choose {label.toLowerCase()}</option>{rows.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>;
}
export async function SalesPerformance({month}:{month:string}) {
  const actor=await requirePageActor(), access=salesAccess(actor.roles);
  if(!access.manage) return null;
  const scope=access.founder ? sql`true` : sql`exists(select 1 from user_departments ud where ud.user_id=${actor.userId} and ud.department_id=d.id)`;
  const deps=(await db.execute<Row>(sql`select id,name from departments d where ${scope} order by name`)).rows;
  const reps=(await db.execute<Row>(sql`select distinct u.id,coalesce(u.name,u.email) name from sales_memberships m join users u on u.id=m.rep_id
    join user_departments md on md.user_id=m.manager_id join departments d on d.id=md.department_id where u.is_active and ${scope} order by name`)).rows;
  const stats=(await db.execute<{name:string;department:string;weight:number; assigned:string; overdue:string;wins:string;value:string;count_goal:string|null;value_goal:string|null}>(sql`
    select coalesce(u.name,u.email) name,d.name department,coalesce(r.weight,0) weight,l.assigned,l.overdue,c.wins,c.value,
    g.count_goal,g.value_goal from sales_memberships m join users u on u.id=m.rep_id
    join user_departments md on md.user_id=m.manager_id join departments d on d.id=md.department_id
    left join sales_routing r on r.rep_id=m.rep_id and r.department_id=d.id
    cross join lateral(select count(*) assigned,count(*) filter(where next_action_at<now() and status not in ('won','lost')) overdue
      from leads where owner_id=m.rep_id and department_id=d.id and archived_at is null) l
    cross join lateral(select count(*) wins,coalesce(sum(c.won_value) filter(where c.currency='INR'),0) value from sales_closings c
      join deals deal on deal.id=c.deal_id where c.rep_id=m.rep_id and deal.department_id=d.id
      and (${access.founder} or exists(select 1 from sales_converted_clients visible where visible.client_id=deal.client_id and visible.department_id=d.id))
      and timezone('Asia/Kolkata',c.closed_at)>=${month}::date and timezone('Asia/Kolkata',c.closed_at)<${month}::date+interval '1 month') c
    cross join lateral(select max(goal) filter(where metric='won_count') count_goal,max(goal) filter(where metric='won_inr') value_goal
      from sales_monthly_goals where month_start=${month}::date and rep_id=m.rep_id and department_id=d.id) g
    where ${scope} order by d.name,name`)).rows;
  const leaders=access.founder?(await db.execute<Row & {slug:string}>(sql`select u.id,coalesce(u.name,u.email) name,r.slug from users u join user_roles ur on ur.user_id=u.id join roles r on r.id=ur.role_id where u.is_active and r.slug in ('sales_head','sales_manager') order by name`)).rows:[];
  return <section className="space-y-4"><form className="flex flex-wrap items-end gap-2"><input type="hidden" name="view" value="sales"/><label>Performance month<input className="input" type="month" name="month" defaultValue={month.slice(0,7)}/></label><button className="button-secondary">Show progress</button></form>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{stats.map(r=><article className="panel" key={r.department+"-"+r.name}><p className="text-sm text-text-muted">{r.department}</p><h2 className="font-semibold">{r.name}</h2>
    <p>{r.wins} wins · Target {r.count_goal??"unset"}</p><p>₹{Number(r.value).toLocaleString("en-IN")} closed · Target {r.value_goal?"₹"+Number(r.value_goal).toLocaleString("en-IN"):"unset"}</p><p>{r.assigned} active records · {r.overdue} overdue · Routing weight {r.weight}</p></article>)}</div>
    <SalesCollections month={month} departments={deps} reps={reps}/>
    <details className="panel"><summary>Targets and automatic distribution</summary>
    <form action={setGoal} className="my-3 grid gap-2 sm:grid-cols-3"><Options rows={deps} label="Department" name="department"/><Options rows={reps} label="Salesperson" name="rep"/><label>Month<input className="input" type="month" name="month" defaultValue={month.slice(0,7)} required/></label>
    <label>Measure<select className="input" name="metric"><option value="won_count">Deals won</option><option value="won_inr">Won deal value (₹)</option></select></label><label>Target<input className="input" name="goal" type="number" min="0.01" step="0.01" required/></label><button className="button-secondary">Save target</button></form>
    <form action={setRouting} className="grid gap-2 sm:grid-cols-3"><Options rows={deps} label="Department" name="department"/><Options rows={reps} label="Salesperson" name="rep"/><label>Share of incoming leads<input className="input" type="number" min="0" max="10" name="weight" defaultValue="1" required/></label>{[["daily","Daily auto-assignments"],["untouched","Uncontacted leads"],["open","Open leads"]].map(([key,label])=><label key={key}>{label} limit<input className="input" type="number" min="0" name={key} placeholder="Unlimited"/></label>)}<p className="text-sm">Limits apply per salesperson and department. Blank limits are unlimited. Equal weights split leads evenly. Use 2 for a double share or 0 to pause.</p><button className="button-secondary">Save distribution</button></form></details>
    {access.founder && <details className="panel"><summary>Reporting hierarchy</summary><form action={setSupervisor} className="grid gap-2 sm:grid-cols-3"><Options name="manager" label="Manager" rows={leaders.filter(r=>r.slug==="sales_manager")}/><Options name="head" label="Sales head" rows={leaders.filter(r=>r.slug==="sales_head")}/><button className="button-secondary">Save reporting line</button></form></details>}</section>;
}
