"use server";
import { sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { requireActor } from "@/lib/authorization/server";
import { salesAccess } from "./access";

async function managementInput(data: FormData) {
  const actor=await requireActor();
  const access=salesAccess(actor.roles);
  const department=z.string().uuid().parse(data.get("department"));
  const rep=z.string().uuid().parse(data.get("rep"));
  if(!access.manage || (!access.founder && !actor.departmentIds.includes(department))) throw Error("Department access required");
  const eligible=await db.execute(sql`select 1 from sales_memberships m join users u on u.id=m.rep_id
    join user_departments d on d.user_id=m.manager_id where m.rep_id=${rep} and u.is_active and d.department_id=${department}
    and exists(select 1 from user_roles ur join roles r on r.id=ur.role_id where ur.user_id=u.id and r.slug in ('sales','sales_rep'))`);
  if(!eligible.rowCount) throw Error("Choose an active representative from an authorized team.");
  return {actor,department,rep};
}
export async function setRouting(data:FormData) {
  const {department,rep}=await managementInput(data);
  const weight=z.coerce.number().int().min(0).max(10).parse(data.get("weight"));
  const limit = (key: string) => {
    const value = data.get(key);
    return value ? z.coerce.number().int().nonnegative().max(1000000).parse(value) : null;
  };
  await db.execute(sql`insert into sales_routing(department_id,rep_id,weight,daily_limit,untouched_limit,open_limit)
    values(${department},${rep},${weight},${limit("daily")},${limit("untouched")},${limit("open")})
    on conflict(department_id,rep_id) do update set weight=excluded.weight,score=0,daily_limit=excluded.daily_limit,untouched_limit=excluded.untouched_limit,open_limit=excluded.open_limit`);
  revalidatePath("/dashboard");
}
export async function setGoal(data:FormData) {
  const {actor,department,rep}=await managementInput(data);
  const month=z.iso.date().parse(String(data.get("month"))+"-01");
  const metric=z.enum(["won_inr","won_count"]).parse(data.get("metric"));
  const goal=z.string().regex(/^\d{1,12}(\.\d{1,2})?$/).parse(data.get("goal"));
  if(Number(goal)<=0 || (metric==="won_count" && !Number.isInteger(Number(goal)))) throw Error("Enter a positive target.");
  await db.execute(sql`insert into sales_monthly_goals(department_id,rep_id,month_start,metric,goal,updated_by)
    values(${department},${rep},${month},${metric},${goal},${actor.userId})
    on conflict(department_id,rep_id,month_start,metric) do update set goal=excluded.goal,updated_by=excluded.updated_by`);
  revalidatePath("/dashboard");
}
export async function setSupervisor(data:FormData) {
  const actor=await requireActor();
  if(!salesAccess(actor.roles).founder) throw Error("Founder access required");
  const manager=z.string().uuid().parse(data.get("manager")),head=z.string().uuid().parse(data.get("head"));
  const valid=await db.execute(sql`insert into sales_supervisors(manager_id,head_id)
    select m.user_id,h.user_id from user_roles m join roles mr on mr.id=m.role_id join users mu on mu.id=m.user_id
    cross join user_roles h join roles hr on hr.id=h.role_id join users hu on hu.id=h.user_id
    where mu.is_active and hu.is_active and mr.slug='sales_manager' and hr.slug='sales_head' and m.user_id=${manager} and h.user_id=${head}
    on conflict(manager_id) do update set head_id=excluded.head_id returning head_id`);
  if(!valid.rowCount) throw Error("Choose active leadership accounts.");
  revalidatePath("/dashboard");
}

export async function setCollectionTarget(data: FormData) {
  const actor = await requireActor();
  const department = z.string().uuid().parse(data.get("department"));
  const access = salesAccess(actor.roles);
  if (!access.manage || (!access.founder && !actor.departmentIds.includes(department))) {
    throw Error("Department access required");
  }
  const rep = data.get("rep") ? (await managementInput(data)).rep : null;
  const month = z.iso.date().parse(String(data.get("month")) + "-01");
  const amount = z.string().regex(/^\d{1,12}(\.\d{1,2})?$/).parse(data.get("goal"));
  if (Number(amount) <= 0) throw Error("Enter a positive target.");
  const conflict = rep
    ? sql`(department_id, month_start, rep_id) where rep_id is not null`
    : sql`(department_id, month_start) where rep_id is null`;
  await db.execute(sql`insert into sales_collection_targets(department_id, rep_id, month_start, target_inr, updated_by)
    values(${department}, ${rep}, ${month}, ${amount}, ${actor.userId})
    on conflict ${conflict} do update set target_inr=excluded.target_inr, updated_by=excluded.updated_by`);
  revalidatePath("/dashboard");
}
