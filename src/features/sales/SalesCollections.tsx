import { sql } from "drizzle-orm";
import { db } from "@/db";
import { requirePageActor } from "@/lib/authorization/server";
import { salesAccess } from "./access";
import { setCollectionTarget } from "./operations-actions";

type Option = { id: string; name: string };
export type Totals = { department_id: string; rep_id: string | null; department: string; rep: string | null; collected: string; remaining: string;
  booked: string; pipeline: string; wins: string; goal: string | null };

const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
export async function readSalesCollections(month: string, departments: Option[]) {
  const actor = await requirePageActor();
  const access = salesAccess(actor.roles);
  if (!access.manage || !departments.length) return [];
  const scoped = access.founder ? sql`true` : sql`exists(select 1 from user_departments ud
    where ud.user_id=${actor.userId} and ud.department_id=d.id)`;
  const result = await db.execute<Totals>(sql`
    with bounds as (select ${month}::date::timestamp at time zone 'Asia/Kolkata' as lo,
      (${month}::date + interval '1 month') at time zone 'Asia/Kolkata' as hi),
    authorized as (select d.id from departments d where ${scoped}),
    visible_deals as (select deal.* from deals deal join authorized d on d.id=deal.department_id
      where exists(select 1 from sales_converted_clients v where v.client_id=deal.client_id and v.department_id=d.id)),
    contracts as (select deal.department_id, c.rep_id, c.currency, c.won_value, c.closed_at, cash.paid, cash.period_paid
      from sales_closings c join visible_deals deal on deal.id=c.deal_id cross join bounds b
      cross join lateral(select coalesce(sum(a.allocated_amount_minor),0)/100 paid,
        coalesce(sum(a.allocated_amount_minor) filter(where p.received_at>=b.lo and p.received_at<b.hi),0)/100 period_paid
        from invoices i join payment_allocations a on a.invoice_id=i.id join payments p on p.id=a.payment_id
        where i.deal_id=c.deal_id and i.client_id=deal.client_id and p.client_id=i.client_id
        and p.status='posted' and p.currency_code='INR' and i.currency_code='INR') cash),
    metrics as (
      select department_id,rep_id,count(*) filter(where closed_at>=lo and closed_at<hi) wins,
        coalesce(sum(won_value) filter(where currency='INR' and closed_at>=lo and closed_at<hi),0) booked,coalesce(sum(period_paid) filter(where currency='INR'),0) collected,
        coalesce(sum(greatest(won_value-paid,0)) filter(where currency='INR'),0) remaining,0::numeric pipeline from contracts cross join bounds group by department_id,rep_id
      union all select department_id,owner_id,0,0,0,0,sum(expected_value) from visible_deals
        where archived_at is null and currency='INR' and stage not in ('won','lost') group by department_id,owner_id
      union all select id,null::uuid,0,0,0,0,0 from authorized
      union all select department_id,rep_id,0,0,0,0,0 from sales_collection_targets join authorized on authorized.id=department_id where month_start=${month}::date),
    totals as (select department_id,rep_id,sum(wins) wins,sum(booked) booked,sum(collected) collected,
      sum(remaining) remaining,sum(pipeline) pipeline from metrics group by grouping sets ((department_id),(department_id,rep_id))
      having grouping(rep_id)=1 or rep_id is not null)
    select t.department_id,t.rep_id,d.name department,coalesce(u.name,u.email) rep,t.collected,t.booked,t.remaining,t.pipeline,t.wins,g.target_inr goal
      from totals t join departments d on d.id=t.department_id left join users u on u.id=t.rep_id
      left join sales_collection_targets g on g.department_id=t.department_id and g.rep_id is not distinct from t.rep_id
      and g.month_start=${month}::date order by d.name,rep nulls first`);
  return result.rows;
}
export function SalesCollections({month,departments,reps,rows}:{month:string;departments:Option[];reps:Option[];rows:Totals[]}) {
  return <section className="panel space-y-4"><h2>Sales-managed contracts and collections</h2>
    <p className="text-sm">Wins, bookings and posted collections are for the selected month in INR. Outstanding balances and open pipeline show current values.</p>
    <div className="grid gap-3 sm:grid-cols-2">{rows.map(row=><div className="rounded border p-3" key={row.department+"-"+row.rep}>
      <strong>{row.department} · {row.rep ?? "Department total"}</strong>
      <p>{row.wins} deals closed · {rupees.format(Number(row.booked))} booked</p>
      <p>{rupees.format(Number(row.collected))} collected{row.goal && <> of {rupees.format(Number(row.goal))} ({Math.round(100*Number(row.collected)/Number(row.goal))}%)</>}</p>
      <p>{rupees.format(Number(row.remaining))} outstanding · {rupees.format(Number(row.pipeline))} open pipeline</p>
    </div>)}</div>
    <details><summary>Set a monthly collection target</summary><form action={setCollectionTarget} className="grid gap-2 sm:grid-cols-2">
      <label>Department<select className="input" name="department" required>{departments.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
      <label>Target for<select className="input" name="rep"><option value="">Whole department</option>{reps.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
      <label>Month<input className="input" type="month" name="month" defaultValue={month.slice(0,7)} required/></label>
      <label>Target in rupees<input className="input" type="number" min=".01" step=".01" name="goal" required/></label>
      <button className="button-secondary">Save collection target</button>
    </form></details></section>;
}
