import { SalesPerformance } from "./SalesPerformance";
import Link from "next/link";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { requirePageActor } from "@/lib/authorization/server";
import { formatMinor, formatMajor } from "@/lib/format";
import { salesAccess } from "./access";
import { assignLeads, recordPayout, savePlan, saveTeam } from "./actions";

type Option = {id:string; name:string};
function Select({label,name,items}:{label:string; name:string; items:Option[]}) {
  return <label>{label}<select className="input" required name={name} defaultValue=""><option value="" disabled>Select {label.toLowerCase()}</option>{items.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>;
}
function Field({label,name,type="text",initial}:{label:string; name:string; type?:string; initial?:string}) {
  return <label>{label}<input required className="input" type={type} name={name} defaultValue={initial}/></label>;
}
export async function SalesWorkspace({month}:{month?:string}) {
  const actor = await requirePageActor();
  const access = salesAccess(actor.roles);
  if (!access.manage && !access.rep) return null;
  if (!access.manage) {
    const result = await db.execute<{status:string; count:string}>(sql`select status,count(*) from leads where owner_id=${actor.userId} and archived_at is null group by status`);
    const followups = await db.execute<Option>(sql`select id,contact_name name from leads where owner_id=${actor.userId} and archived_at is null and next_action_at<=now() and status not in ('won','lost') order by next_action_at limit 25`);
    return <section className="panel space-y-4"><h1 className="text-2xl font-semibold">My sales</h1><Link className="button-primary" href="/crm/leads">Open my leads</Link><ul>{result.rows.map(row=><li key={row.status}>{row.status} · {row.count}</li>)}</ul><h2>Follow-ups due</h2>{followups.rows.length ? <ul>{followups.rows.map(lead=><li key={lead.id}><Link className="nx-link" href={`/crm/leads/${lead.id}`}>{lead.name}</Link></li>)}</ul>:<p>No follow-ups due.</p>}</section>;
  }
  const period = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month + "-01" : null;
  const closingScope = access.founder ? sql`true` : sql`exists(select 1 from deals scoped_deal
    join sales_converted_clients visible on visible.client_id=scoped_deal.client_id and visible.department_id=scoped_deal.department_id
    join user_departments ud on ud.department_id=visible.department_id and ud.user_id=${actor.userId}
    where scoped_deal.id=c.deal_id)`;
  const closingPeriod = period ? sql`and c.closed_at >= (${period}::date::timestamp at time zone 'Asia/Kolkata')
    and c.closed_at < ((${period}::date + interval '1 month') at time zone 'Asia/Kolkata')` : sql``;
  const installed = await db.execute(sql`select to_regclass('sales_monthly_goals') as installed`);
  if (!installed.rows[0]?.installed) return <section className="panel"><h1>Sales workspace</h1><p>Team setup will open after the sales database migration is installed.</p></section>;
  const today = new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const performanceMonth=period ?? today.slice(0,7)+"-01";
  const title=access.founder?"Sales dashboard":access.head?"Sales Head dashboard":"Sales Manager dashboard";
  const fullCoverage=access.founder || !(await db.execute(sql`select 1 from departments d where not exists(select 1 from user_departments ud where ud.user_id=${actor.userId} and ud.department_id=d.id) limit 1`)).rowCount;
  if(!fullCoverage) return <section className="space-y-4"><h1 className="text-2xl font-semibold">{title}</h1><SalesPerformance month={performanceMonth}/><Link href="/crm/leads">Manage authorized leads</Link></section>;
  const [members,departments,inbox,performance,payouts,plans,teams,balances,leaders] = await Promise.all([
    db.execute<Option & {slug:string}>(sql`select u.id,coalesce(u.name,u.email) name,r.slug from users u join user_roles ur on ur.user_id=u.id join roles r on r.id=ur.role_id where u.is_active and r.slug in ('sales','sales_rep','sales_manager') order by name`),
    db.execute<Option>(sql`select id,name from departments order by name`),
    db.execute<Option>(sql`select id,contact_name name from leads where owner_id is null and archived_at is null order by created_at,id limit 100`),
    db.execute<{rep:string; manager:string; currency:string; wins:string; won:string; earned:string; collected:string; pending:string; paid:string}>(sql`select coalesce(u.name,u.email) rep,coalesce(m.name,m.email) manager,c.currency,count(*) wins,
      sum(won_value) won,coalesce(sum(earned_minor),0) earned,sum(collected_minor) collected,count(*) filter(where plan_id is null) pending,
      (select coalesce(sum(p.amount_minor),0) from sales_payouts p where p.rep_id=c.rep_id and p.currency=c.currency) paid
      from sales_closing_totals c join users u on u.id=c.rep_id join users m on m.id=c.manager_id
      where ${closingScope} ${closingPeriod} group by c.rep_id,u.id,m.id,c.currency order by manager,rep`),
    db.execute<{rep:string; currency:string; amount_minor:string; reference:string}>(sql`select coalesce(u.name,u.email) rep,p.currency,p.amount_minor,p.reference from sales_payouts p join users u on u.id=p.rep_id order by paid_at desc limit 50`),
    db.execute<{name:string; starts_on:string; currency:string; minimum_value:string; rate_bps:number}>(sql`select d.name,p.starts_on,p.currency,p.minimum_value,p.rate_bps from sales_plans p join departments d on d.id=p.department_id order by starts_on desc, minimum_value limit 100`),
    db.execute<{rep_id:string; rep:string; manager:string; assigned:string; qualified:string; overdue:string}>(sql`select u.id rep_id,coalesce(u.name,u.email) rep,coalesce(g.name,g.email) manager,count(l.id) assigned,
      count(l.id) filter(where l.status='qualified') qualified,count(l.id) filter(where l.status not in ('won','lost') and l.next_action_at<now()) overdue
      from sales_memberships m join users u on u.id=m.rep_id join users g on g.id=m.manager_id left join leads l on l.owner_id=m.rep_id and l.archived_at is null
      group by u.id,g.id order by manager,rep`),
    db.execute<{rep:string; currency:string; earned:string; paid:string}>(sql`select coalesce(u.name,u.email) rep,c.currency,coalesce(sum(c.earned_minor),0) earned,
      (select coalesce(sum(p.amount_minor),0) from sales_payouts p where p.rep_id=c.rep_id and p.currency=c.currency) paid
      from sales_closing_totals c join users u on u.id=c.rep_id where ${closingScope} group by u.id,c.rep_id,c.currency order by rep`),
    db.execute<{name:string; assignments:string; reps:string}>(sql`select coalesce(u.name,u.email) name,count(h.id) assignments,count(distinct h.rep_id) reps from users u left join sales_assignment_history h on h.assigned_by=u.id where exists(select 1 from user_roles ur join roles r on r.id=ur.role_id where ur.user_id=u.id and r.slug in ('sales_head','sales_manager')) group by u.id order by name`)
  ]);
  const reps = members.rows.filter(r=>["sales_rep","sales"].includes(r.slug));
  const managers = members.rows.filter(r=>r.slug==="sales_manager");
  return <main className="space-y-5"><h1 className="text-2xl font-semibold">{title}</h1>
    <SalesPerformance month={performanceMonth}/><Link className="nx-link" href="/crm/leads">All leads</Link>
    <details className="panel space-y-3"><summary>Manual distribution · {inbox.rows.length === 100 ? "100+" : inbox.rows.length} waiting</summary>{inbox.rows.length ? <form action={assignLeads} className="grid gap-3">
      <div className="max-h-64 overflow-y-auto">{inbox.rows.map(lead=><label key={lead.id} className="flex items-center gap-3 py-2"><input type="checkbox" name="lead" value={lead.id}/>{lead.name}</label>)}</div>
      <fieldset><legend>Distribute evenly among selected reps</legend>{teams.rows.length ? reps.filter(rep=>teams.rows.some(team=>team.rep_id===rep.id)).map(rep=><label className="flex items-center gap-2 py-2" key={rep.id}><input type="checkbox" name="rep" value={rep.id}/>{rep.name}</label>):<p>Add a team member first.</p>}</fieldset><button className="button-primary">Assign selected leads</button>
    </form>:<p>All leads have an owner.</p>}</details>
    <section className="panel space-y-2"><h2>Leadership activity</h2>{leaders.rows.map((r,i)=><p key={i}>{r.name} · {r.assignments} assignments to {r.reps} reps</p>)}<h2>Team workload</h2>{teams.rows.map((r,i)=><p key={i}><strong>{r.rep}</strong> · {r.manager} · {r.assigned} assigned · {r.qualified} qualified · {r.overdue} overdue</p>)}</section>
    <section className="panel space-y-3"><h2>Salesperson closings by manager</h2><form className="flex flex-wrap items-end gap-2"><input type="hidden" name="view" value="sales"/><label>Closing month<input className="input" type="month" name="month" defaultValue={period?.slice(0,7)}/></label><button className="button-secondary">Filter closings</button><Link href="/dashboard?view=sales">All time</Link></form>{performance.rows.length===0 && <p>No attributed closings yet.</p>}
      {performance.rows.map((r,i)=><article key={i} className="rounded-xl border border-border p-3"><strong>{r.rep}</strong> · {r.manager}
        <p>{r.wins} won · {formatMajor(r.won,r.currency)} deal value</p><p>Collected {formatMinor(r.collected,r.currency)} · Earned {formatMinor(r.earned,r.currency)}</p>
        {Number(r.pending)>0 && <p>{r.pending} closing(s) need a commission plan review.</p>}</article>)}</section>
    {access.founder && <section className="panel space-y-4"><h2>Team and commission setup</h2><form action={saveTeam} className="grid gap-3 sm:grid-cols-3">
      <Select label="Manager" name="manager" items={managers}/><Select label="Salesperson" name="rep" items={reps}/><button className="button-secondary">Save team membership</button></form>
      <form action={savePlan} className="grid gap-3 sm:grid-cols-3"><Select label="Department" name="department" items={departments.rows}/>
      <Field label="Effective date" type="date" name="start"/><Field label="Currency" name="currency" initial="INR"/>
      <Field label="Minimum deal value" name="minimum" initial="0"/><Field label="Commission (%)" name="rate"/><button className="button-secondary">Approve rate</button></form></section>}
    <section className="panel"><h2>Approved rates</h2>{plans.rows.map((p,i)=><p key={i}>{p.name} · {p.starts_on} · from {formatMajor(p.minimum_value,p.currency)} · {p.rate_bps/100}%</p>)}</section>
    <section className="panel space-y-3"><h2>Team payouts · all time</h2>{access.head && <form action={recordPayout} className="grid gap-3 sm:grid-cols-2">
      <Select label="Paid to" name="rep" items={reps}/><Field label="Amount transferred" name="amount"/><Field label="Currency" name="currency" initial="INR"/>
      <Field label="Transfer reference" name="reference"/><button className="button-primary">Record completed payout</button></form>}
      {balances.rows.map((r,i)=><p key={i}><strong>{r.rep}</strong> · Paid {formatMinor(r.paid,r.currency)} · Balance {formatMinor(BigInt(r.earned)-BigInt(r.paid),r.currency)}</p>)}
      {payouts.rows.map((p,i)=><p key={i}>{p.rep} · {formatMinor(p.amount_minor,p.currency)} · {p.reference}</p>)}</section>
  </main>;
}

