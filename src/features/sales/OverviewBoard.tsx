"use client";
import { InventoryList } from "./InventoryList";
import type { Inventory, InventoryFilter } from "./inventory";
import Link from "next/link";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useState } from "react";
import { CalendarDays, Users, UserCheck, Trophy, BriefcaseBusiness, Wallet, Layers } from "lucide-react";
import type { Totals } from "./SalesCollections";


export type Rep = { rep_id:string; department_id:string; name:string; department:string; assigned:string; qualified:string; wins:string; overdue:string; weight:number;daily_limit:string|null; value:string; count_goal:string|null; value_goal:string|null };
const money = (amount:number) => new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2}).format(amount);
function Progress({label,value,goal,cash=false}:{label:string;value:number;goal:number;cash?:boolean}) {
  const percent=goal>0 ? Math.round(100*value/goal) : null;
  const format=cash ? money : (n:number)=>n.toLocaleString("en-IN");
  return <div className="sx-progress"><div><strong>{label}</strong><b>{percent===null?"Target not set":percent+"%"}</b></div>
    <progress aria-label={label} max={100} value={Math.min(percent??0,100)} data-tone={percent===null?"empty":percent>=60?"green":percent>=30?"amber":"red"}/>
    <small>{format(value)} achieved{goal>0?" of "+format(goal)+" · "+format(Math.max(0,goal-value))+" remaining":" · Target unset"}</small></div>;
}
function openPanel(id:string) {
  const panel=document.getElementById(id);
  if (!(panel instanceof HTMLDetailsElement)) return;
  panel.open=true;
  panel.querySelector("summary")?.focus();
  panel.scrollIntoView({block:"start"});
}
export function OverviewBoard({month,departments,reps,totals,inventory,initialDepartment}:{initialDepartment?:string;inventory:Inventory[];month:string;departments:{id:string;name:string}[];reps:Rep[];totals:Totals[]}) {
  const [department,setDepartment]=useState(initialDepartment??"");
  const team=reps.filter(r=>!department||r.department_id===department);
  const balances=totals.filter(r=>!department||r.department_id===department);
  const summary=balances.filter(r=>r.rep_id===null);
  const [filter,setFilter]=useState<InventoryFilter|"wins"|null>(null);
  const inventoryRows=inventory.filter(row=>!department||row.department_id===department);
  const count=(key:InventoryFilter)=>inventoryRows.reduce((total,row)=>total+row[key],0);
  const leads=count("total"), qualified=count("qualified");
  const sum=(field:"collected"|"booked"|"pipeline")=>summary.reduce((n,r)=>n+Number(r[field]),0);
  const wins=summary.reduce((n,r)=>n+Number(r.wins),0);
  const targetTeams=team.filter(r=>Number(r.count_goal)>0);
  const collectionGoals=summary.filter(r=>Number(r.goal)>0);
  const period=month.slice(0,7);
  const monthName=new Intl.DateTimeFormat("en-IN",{month:"long",year:"numeric",timeZone:"UTC"}).format(new Date(month+"T00:00:00Z"));
  const metrics: {label:string;value:string|number;caption:string;Icon:typeof Users;filter?:InventoryFilter|"wins"}[]=[
    {label:"Total leads",value:leads,caption:"Authorized inventory · all time",Icon:Users,filter:"total"},
    {label:"New leads",value:count("fresh"),caption:monthName,Icon:Users,filter:"fresh"},
    {label:"Assigned leads",value:count("assigned"),caption:"Current sales-team ownership",Icon:UserCheck,filter:"assigned"},
    {label:"Unassigned leads",value:count("unassigned"),caption:"Open and eligible for assignment",Icon:Users,filter:"unassigned"},
    {label:"Qualified leads",value:qualified,caption:"Currently in qualified stage",Icon:UserCheck,filter:"qualified"},
    {label:"Deals closed",value:wins,caption:monthName,Icon:Trophy,filter:"wins"},
    {label:"Booked revenue",value:money(sum("booked")),caption:"Sales-managed INR contracts",Icon:BriefcaseBusiness},
    {label:"Payments received",value:money(sum("collected")),caption:"Posted allocations this period",Icon:Wallet},
    {label:"Sales pipeline",value:money(sum("pipeline")),caption:"Current open contract value",Icon:Layers}
  ];
  return <div className="sx-board"><header><div><h1>Sales Overview</h1><p>Track, manage and grow your sales performance.</p></div><span className="sx-badge"><CalendarDays size={14}/>{monthName}</span></header>
    <form className="sx-filters" method="get"><input type="hidden" name="view" value="sales"/>
    <label>Department<select name="department" value={department} onChange={e=>setDepartment(e.target.value)}><option value="">All departments</option>{departments.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
    <label>Reporting month<input type="month" name="month" defaultValue={period} required/></label><button>Apply month</button><button type="button" className="sx-secondary" onClick={()=>openPanel("sales-routing")}>Distribution settings</button><button type="button" className="sx-primary" onClick={()=>openPanel("sales-targets")}>Set target</button></form>
    <div className="sx-metrics">{metrics.map(({label,value,caption,Icon,filter:metricFilter})=><article key={label}><div><span>{metricFilter?<button className="sx-kpi-link" onClick={()=>setFilter(metricFilter)}>{label}</button>:label}</span><Icon size={17}/></div><strong>{value}</strong><small>{caption}</small></article>)}</div>
    {filter&&<InventoryList key={department+month+filter} filter={filter} department={department} month={month} close={()=>setFilter(null)}/>}
    <section><h2>Lead ownership</h2><div className="flex flex-wrap gap-3">{(["assigned","unassigned","internal","review"] as const).map(bucket=><button className="button-secondary" key={bucket} onClick={()=>setFilter(bucket)}>{bucket==="internal"?"Internal owner":bucket==="review"?"Requires review":bucket==="assigned"?"Sales team":"Unassigned"} · {count(bucket)}</button>)}</div></section>
    <section><h2>Monthly target achievement</h2><div className="sx-targets">
      <Progress label="Revenue collected" cash value={collectionGoals.length?collectionGoals.reduce((n,r)=>n+Number(r.collected),0):sum("collected")} goal={collectionGoals.reduce((n,r)=>n+Number(r.goal),0)}/>
      <Progress label="Deals closed" value={targetTeams.length?targetTeams.reduce((n,r)=>n+Number(r.wins),0):wins} goal={targetTeams.reduce((n,r)=>n+Number(r.count_goal),0)}/>
    </div></section>
    <section><h2>Lead qualification</h2><p>{qualified} qualified of {leads} authorized leads · {leads?(100*qualified/leads).toFixed(1)+"%":"—"}</p><div className="sx-track"><i style={{width:(leads?100*qualified/leads:0)+"%"}}/></div></section>
    <section><h2>Department performance</h2>{summary.some(row=>Number(row.booked)||Number(row.collected))?
      <div className="sx-chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={summary.map(row=>({department:row.department,Booked:Number(row.booked),Collected:Number(row.collected)}))}>
        <CartesianGrid vertical={false} stroke="#e8ede6"/><XAxis dataKey="department" tickLine={false}/><YAxis width={62} tickFormatter={n=>new Intl.NumberFormat("en-IN",{notation:"compact"}).format(Number(n))}/>
        <Tooltip formatter={n=>money(Number(n))}/><Legend/><Bar dataKey="Booked" fill="#54754e" radius={[4,4,0,0]}/><Bar dataKey="Collected" fill="#c63e21" radius={[4,4,0,0]}/>
      </BarChart></ResponsiveContainer></div>:<p>No bookings or collections for this period.</p>}</section>
    <section><h2>Team performance</h2><div className="sx-roster">{Array.from(new Set(team.map(r=>r.rep_id))).map(id=>{
      const rows=team.filter(r=>r.rep_id===id);
      const first=rows[0];
      const total=(field:"assigned"|"qualified"|"wins"|"value"|"overdue")=>rows.reduce((n,r)=>n+Number(r[field]),0);
      const assigned=total("assigned");
      return <article key={id}><div className="sx-identity"><span className="sx-avatar">{first.name.trim().slice(0,1)}</span><div><strong>{first.name}</strong><small>{rows.map(r=>r.department).join(" · ")}</small></div><div className="sx-amount"><strong>{money(total("value"))}</strong><small>Booked</small></div></div>
      <dl>{[["Assigned leads",assigned],["Qualified",total("qualified")],["Deals won",total("wins")],["Wins / assigned",assigned?(100*total("wins")/assigned).toFixed(1)+"%":"—"]].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {rows.map(r=>{
        const cash=balances.find(t=>t.rep_id===id&&t.department_id===r.department_id);
        return <Progress key={r.department_id} label={r.department+(cash?.goal?" collections":" bookings")} cash value={cash?.goal?Number(cash.collected):Number(r.value)} goal={Number(cash?.goal??r.value_goal)}/>;
      })}
      <details><summary>Allocation and follow-ups</summary>{rows.map(r=><p key={r.department_id}>{r.department} · {r.weight>0?"Routing weight "+r.weight:"Routing paused"} · {r.overdue} overdue</p>)}</details></article>;
    })}</div>{team.length===0&&<p>No salespeople in this department.</p>}</section>
    <section><h2>Follow-ups needing attention</h2><p>{team.reduce((n,r)=>n+Number(r.overdue),0)} overdue across the selected team</p><Link className="nx-link" href="/crm/leads">Open leads</Link></section></div>;
}