"use client";
import Link from "next/link";
import { useEffect,useState } from "react";
import { loadInventory } from "./inventory-action";
import type { InventoryFilter } from "./inventory";
export function InventoryList({month,department,filter,close}:{month:string;department:string;filter:InventoryFilter|"wins";close:()=>void}){
  const [page,setPage]=useState(0);
  const [rows,setRows]=useState<Awaited<ReturnType<typeof loadInventory>>|null>(null);
  const [error,setError]=useState(false);
  useEffect(()=>{let active=true;
    loadInventory({month,department,filter,page}).then(result=>{if(active)setRows(result)}).catch(()=>{if(active)setError(true)});
    return ()=>{active=false};
  },[month,department,filter,page]);
  function move(next:number){setRows(null);setError(false);setPage(next);}
  return <section><button type="button" className="button-secondary float-right" onClick={close}>Close</button><h2>{filter==="wins"?"Closed deals":(filter==="fresh"?"New":filter==="total"?"All":filter)+" leads"}</h2>
    {error?<p role="alert">Could not load this list. Close and reopen to retry.</p>:rows===null?<p role="status">Loading leads…</p>:<>
    {rows.length===0?<p>No matching records.</p>:<ul>{rows.slice(0,20).map(r=><li key={r.id} className="flex flex-wrap justify-between gap-2 border-b py-2"><Link className="nx-link" href={(filter==="wins"?"/crm/deals/":"/crm/leads/")+r.id}>{r.contact_name}</Link><span>{r.status} · {r.bucket}</span></li>)}</ul>}
    <div className="flex gap-2"><button disabled={!page} onClick={()=>move(page-1)}>Previous</button><span>Page {page+1}</span><button disabled={rows.length<=20} onClick={()=>move(page+1)}>Next</button></div></>}
  </section>;
}
