import { sql } from "drizzle-orm";
import { db } from "@/db";
import { requireActor } from "@/lib/authorization/server";
import { salesAccess } from "./access";
import { inventoryRelation } from "./inventory-relation";

export type Bucket = "assigned"|"unassigned"|"internal"|"review";
export type Inventory = { department_id:string|null; total:number; fresh:number; qualified:number } & Record<Bucket,number>;
export const inventoryFilters=["total","fresh","qualified","assigned","unassigned","internal","review"] as const;
export type InventoryFilter=typeof inventoryFilters[number];

async function inventoryQuery(month:string) {
  const actor=await requireActor();
  const access=salesAccess(actor.roles);
  if(!access.manage) throw Error("Sales management access required.");
  return inventoryRelation(month,actor.userId,access.founder);
}
export async function inventoryTotals(month:string) {
  return (await db.execute<Inventory>(sql`${await inventoryQuery(month)}
    select department_id,count(*)::int total,count(*) filter(where fresh)::int fresh,count(*) filter(where status='qualified')::int qualified,
      count(*) filter(where bucket='assigned')::int assigned,count(*) filter(where bucket='internal')::int internal,
      count(*) filter(where bucket='review')::int review,count(*) filter(where bucket='unassigned')::int unassigned
    from inventory group by department_id`)).rows;
}
export async function inventoryPage(month:string,department:string,filter:InventoryFilter,page:number) {
  const condition=filter==="total"?sql`true`:filter==="fresh"?sql`fresh`:filter==="qualified"?sql`status='qualified'`:sql`bucket=${filter}`;
  return (await db.execute<{id:string;contact_name:string;status:string;bucket:string}>(sql`${await inventoryQuery(month)}
    select id,contact_name,status,bucket from inventory where ${condition} and ${department?sql`department_id=${department}`:sql`true`}
    order by created_at desc,id limit 21 offset ${page*20}`)).rows;
}
