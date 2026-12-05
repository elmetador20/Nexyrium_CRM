"use client";
import { ACQUISITION_SOURCES,ACQUISITION_LABELS } from "../crm/leads/acquisition-source";
import { useState } from "react";
import { previewCandidates } from "./inventory-action";
import { assignLeads } from "./actions";
type Option={id:string;name:string};
export function BatchAssignment({departments,reps}:{departments:Option[];reps:Option[]}) {
  const [rows,setRows]=useState<(Option&{total:number})[]>([]);
  const [department,setDepartment]=useState("");
  const [plan,setPlan]=useState<{lead:Option;rep:Option}[]>([]);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  return <details className="panel"><summary>Distribute existing unassigned leads</summary>
    <form className="grid gap-2 sm:grid-cols-3" onChange={()=>{setRows([]);setPlan([]);setMessage("")}} onSubmit={async e=>{
      e.preventDefault();const data=new FormData(e.currentTarget);setBusy(true);
      try{const result=await previewCandidates(data);setRows(result);setDepartment(String(data.get("department")));setPlan([]);setMessage(result.length?result[0].total+" eligible leads. Select from the oldest 100.":"No eligible leads.");}catch{setMessage("Could not load candidates. Check access and date range.")}finally{setBusy(false)}
    }}><fieldset disabled={busy} className="contents">
    <label>Department<select className="input" name="department" required>{departments.map(d=><option value={d.id} key={d.id}>{d.name}</option>)}</select></label>
    <label>Acquisition source<select className="input" name="source"><option value="">All sources</option>{ACQUISITION_SOURCES.map(s=><option key={s} value={s}>{ACQUISITION_LABELS[s]}</option>)}</select></label>
    <label>Stage<select className="input" name="stage">{["","new","contacted","qualified","proposal"].map(s=><option key={s} value={s}>{s||"All open stages"}</option>)}</select></label>
    <label>Created from<input type="date" name="from" className="input"/></label><label>Through<input type="date" name="to" className="input"/></label>
    <button className="button-secondary">Find eligible leads</button></fieldset></form>
    <p role="status">{message}</p>
    {rows.length>0&&<form onChange={()=>setPlan([])} onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget);
      const recipients=reps.filter(r=>data.getAll("rep").includes(r.id));
      const selected=rows.filter(l=>data.getAll("lead").includes(l.id)).sort((a,b)=>a.id.localeCompare(b.id));
      if(!selected.length||!recipients.length){setMessage("Select leads and at least one salesperson.");return}
      setPlan(selected.map((lead,i)=>({lead,rep:recipients[i%recipients.length]})));
    }}><fieldset disabled={busy}><legend>Select leads</legend><div className="max-h-48 overflow-auto">{rows.map(r=><label key={r.id} className="block"><input type="checkbox" name="lead" value={r.id}/> {r.name}</label>)}</div></fieldset>
    <fieldset disabled={busy}><legend>Choose one salesperson or split evenly among several</legend>{reps.map(r=><label key={r.id} className="block"><input type="checkbox" name="rep" value={r.id}/> {r.name}</label>)}<button className="button-secondary">Preview assignments</button></fieldset></form>}
    {plan.length>0&&<div><ul>{plan.map(p=><li key={p.lead.id}>{p.lead.name} → {p.rep.name}</li>)}</ul><button className="button-primary" disabled={busy} onClick={async()=>{
      const data=new FormData();data.set("confirmed","yes");data.set("department",department);
      plan.forEach(p=>data.append("lead",p.lead.id));for(const id of new Set(plan.map(p=>p.rep.id)))data.append("rep",id);
      setBusy(true);try{await assignLeads(data);setMessage(plan.length+" leads assigned.");setRows([]);setPlan([]);}catch{setMessage("Batch was not assigned. Refresh candidates and verify department eligibility.");setPlan([])}finally{setBusy(false)}
    }}>Confirm {plan.length} assignments</button></div>}
  </details>;
}
