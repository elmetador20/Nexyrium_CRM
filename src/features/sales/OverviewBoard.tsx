"use client";
import { useState } from "react";
import { CalendarDays, Users, UserCheck, Trophy, BriefcaseBusiness, Wallet, Layers } from "lucide-react";
import type { Totals } from "./SalesCollections";
import styles from "./overview.module.css";

export type Rep = { rep_id:string; department_id:string; name:string; department:string; assigned:string; qualified:string; wins:string; overdue:string; weight:number; value:string; count_goal:string|null; value_goal:string|null };
const money = (amount:number) => new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2}).format(amount);
function Progress({label,value,goal,cash=false}:{label:string;value:number;goal:number;cash?:boolean}) {
  const percent=goal>0 ? Math.round(100*value/goal) : null;
  const format=cash ? money : (n:number)=>n.toLocaleString("en-IN");
  return <div className={styles.progress}><div><strong>{label}</strong><b>{percent===null?"—":percent+"%"}</b></div>
    <progress aria-label={label} max={100} value={Math.min(percent??0,100)} data-tone={percent===null?"empty":percent>=60?"green":percent>=30?"amber":"red"}/>
    <small>{format(value)} achieved{goal>0?" of "+format(goal):" · Target unset"}</small></div>;
}
export function OverviewBoard({month,departments,reps,totals}:{month:string;departments:{id:string;name:string}[];reps:Rep[];totals:Totals[]}) {
  const [department,setDepartment]=useState("");
  const team=reps.filter(r=>!department||r.department_id===department);
  const balances=totals.filter(r=>!department||r.department_id===department);
  const summary=balances.filter(r=>r.rep_id===null);
  const leads=team.reduce((n,r)=>n+Number(r.assigned),0);
  const qualified=team.reduce((n,r)=>n+Number(r.qualified),0);
  const sum=(field:"collected"|"booked"|"pipeline")=>summary.reduce((n,r)=>n+Number(r[field]),0);
  const wins=team.reduce((n,r)=>n+Number(r.wins),0);
  const targetTeams=team.filter(r=>Number(r.count_goal)>0);
  const collectionGoals=summary.filter(r=>Number(r.goal)>0);
  const period=month.slice(0,7);
  const monthName=new Intl.DateTimeFormat("en-IN",{month:"long",year:"numeric",timeZone:"UTC"}).format(new Date(month+"T00:00:00Z"));
  const metrics=[
    {label:"Total leads",value:leads,caption:"Currently assigned to team",Icon:Users},
    {label:"Qualified leads",value:qualified,caption:"Currently in qualified stage",Icon:UserCheck},
    {label:"Deals closed",value:wins,caption:monthName,Icon:Trophy},
    {label:"Booked revenue",value:money(sum("booked")),caption:"Sales-managed INR contracts",Icon:BriefcaseBusiness},
    {label:"Payments received",value:money(sum("collected")),caption:"Posted allocations this period",Icon:Wallet},
    {label:"Sales pipeline",value:money(sum("pipeline")),caption:"Current open contract value",Icon:Layers}
  ];
  return <div className={styles.board}><header><div><h1>Sales Overview</h1><p>Monitor your sales team’s performance</p></div><span className={styles.badge}><CalendarDays size={14}/>{monthName}</span></header>
    <form className={styles.filters} method="get"><input type="hidden" name="view" value="sales"/>
    <label>Department<select value={department} onChange={e=>setDepartment(e.target.value)}><option value="">All departments</option>{departments.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
    <label>Reporting month<input type="month" name="month" defaultValue={period} required/></label><button>Apply month</button></form>
    <div className={styles.metrics}>{metrics.map(({label,value,caption,Icon})=><article key={label}><div><span>{label}</span><Icon size={17}/></div><strong>{value}</strong><small>{caption}</small></article>)}</div>
    <section><h2>Monthly target achievement</h2><div className={styles.targets}>
      <Progress label="Revenue collected" cash value={collectionGoals.length?collectionGoals.reduce((n,r)=>n+Number(r.collected),0):sum("collected")} goal={collectionGoals.reduce((n,r)=>n+Number(r.goal),0)}/>
      <Progress label="Deals closed" value={targetTeams.length?targetTeams.reduce((n,r)=>n+Number(r.wins),0):wins} goal={targetTeams.reduce((n,r)=>n+Number(r.count_goal),0)}/>
    </div></section>
    <section><h2>Salesperson performance</h2><div className={styles.roster}>{team.map(r=>{
      const cash=balances.find(t=>t.rep_id===r.rep_id&&t.department_id===r.department_id);
      return <article key={r.department_id+r.rep_id}><div className={styles.identity}><span className={styles.avatar}>{r.name.trim().slice(0,1)}</span><div><strong>{r.name}</strong><small>{r.department}</small></div><div className={styles.amount}><strong>{money(Number(r.value))}</strong><small>Booked</small></div></div>
      <dl>{[["Leads",r.assigned],["Qualified",r.qualified],["Won",r.wins],["Wins / active leads",Number(r.assigned)?(100*Number(r.wins)/Number(r.assigned)).toFixed(1)+"%":"—"]].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <Progress label={cash?.goal?"Collection target":"Booked revenue target"} cash value={cash?.goal?Number(cash.collected):Number(r.value)} goal={Number(cash?.goal??r.value_goal)}/>
      <small>{r.overdue} overdue follow-ups · Routing weight {r.weight}</small></article>;
    })}</div>{team.length===0&&<p>No salespeople in this department.</p>}</section></div>;
}
