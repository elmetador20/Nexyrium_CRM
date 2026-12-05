"use server";
import { ACQUISITION_SOURCES } from "../crm/leads/acquisition-source";
import { acquisitionExpression } from "../crm/leads/acquisition-query";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { requireActor } from "@/lib/authorization/server";
import { salesAccess } from "./access";
import { availableForAssignment } from "./lead-privacy";
import { z } from "zod";
import { inventoryFilters, inventoryPage } from "./inventory";
export async function loadInventory(input:unknown) {
  const {month,department,filter,page}=z.object({month:z.iso.date(),department:z.union([z.uuid(),z.literal("")]),filter:z.union([z.enum(inventoryFilters),z.literal("wins")]),page:z.number().int().min(0).max(1000000)}).parse(input);
  if(filter==="wins") {
    const actor=await requireActor(), access=salesAccess(actor.roles);
    if(!access.manage)throw Error("Sales management access required.");
    return (await db.execute<{id:string;contact_name:string;status:string;bucket:string}>(sql`
      select d.id,d.title contact_name,'won' status,c.currency bucket from sales_closings c
      join deals d on d.id=c.deal_id join sales_converted_clients v on v.client_id=d.client_id and v.department_id=d.department_id
      where (${access.founder} or exists(select 1 from user_departments ud where ud.user_id=${actor.userId} and ud.department_id=d.department_id))
      and ${department?sql`d.department_id=${department}`:sql`true`}
      and c.closed_at >= (${month}::date::timestamp at time zone 'Asia/Kolkata')
      and c.closed_at < ((${month}::date+interval '1 month') at time zone 'Asia/Kolkata')
      order by c.closed_at desc,d.id limit 21 offset ${page*20}`)).rows;
  }
  return inventoryPage(month,department,filter,page);
}

export async function previewCandidates(form:FormData) {
  const actor=await requireActor();
  const department=z.uuid().parse(form.get("department"));
  const access=salesAccess(actor.roles);
  if(!access.manage||(!access.founder&&!actor.departmentIds.includes(department)))throw Error("Department access required");
  const from=form.get("from")?z.iso.date().parse(form.get("from")):null;
  const to=form.get("to")?z.iso.date().parse(form.get("to")):null;
  if(from&&to&&from>to)throw Error("Invalid date range");
  const stage=z.enum(["","new","qualified","contacted","proposal"]).parse(form.get("stage"));
  const source=z.union([z.enum(ACQUISITION_SOURCES),z.literal("")]).parse(form.get("source"));
  return (await db.execute<{id:string;name:string;total:number}>(sql`select id,contact_name name,(count(*) over())::int total
    from leads where ${availableForAssignment()}
    and department_id=${department}
    and ${source?sql`${acquisitionExpression()}=${source}`:sql`true`} and ${stage?sql`status=${stage}`:sql`true`}
    and ${from?sql`created_at >= (${from}::date::timestamp at time zone 'Asia/Kolkata')`:sql`true`}
    and ${to?sql`created_at < ((${to}::date+1)::timestamp at time zone 'Asia/Kolkata')`:sql`true`}
    order by created_at,id limit 100`)).rows;
}