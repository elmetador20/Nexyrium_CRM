"use server";

import { availableForAssignment } from "./lead-privacy";
import { sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { requireActor } from "@/lib/authorization/server";
import { salesAccess } from "./access";

const id = z.string().uuid();
const decimal = z.string().regex(/^\d{1,12}(\.\d{1,2})?$/);
const currencyCode = z.string().regex(/^[A-Z]{3}$/);

export async function saveTeam(form: FormData) {
  const actor = await requireActor();
  if (!salesAccess(actor.roles).founder) throw new Error("Founder access required");
  const rep = id.parse(form.get("rep")), manager = id.parse(form.get("manager"));
  const result = await db.execute(sql`insert into sales_memberships(rep_id,manager_id)
    select a.id,b.id from users a, users b where a.id=${rep} and b.id=${manager}
    and a.is_active and b.is_active and exists(select 1 from user_roles ur join roles r on r.id=ur.role_id where ur.user_id=a.id and r.slug in ('sales','sales_rep'))
    and exists(select 1 from user_roles ur join roles r on r.id=ur.role_id where ur.user_id=b.id and r.slug='sales_manager')
    on conflict(rep_id) do update set manager_id=excluded.manager_id returning rep_id`);
  if (!result.rowCount) throw new Error("Select an active representative and manager.");
  revalidatePath("/dashboard");
}
export async function savePlan(form: FormData) {
  const actor = await requireActor();
  if (!salesAccess(actor.roles).founder) throw new Error("Founder access required");
  const rate = Math.round(Number(decimal.parse(form.get("rate"))) * 100);
  if (rate > 10000) throw new Error("Enter a rate from 0 to 100 percent.");
  await db.execute(sql`insert into sales_plans(department_id,starts_on,currency,minimum_value,rate_bps,approved_by)
    values(${id.parse(form.get("department"))},${z.iso.date().parse(form.get("start"))},${currencyCode.parse(form.get("currency"))},
    ${decimal.parse(form.get("minimum"))},${rate},${actor.userId})`);
  revalidatePath("/dashboard");
}
export async function assignLeads(form: FormData) {
  const actor = await requireActor();
  if (!salesAccess(actor.roles).manage) throw new Error("Sales management access required");
  if(form.get("confirmed")!=="yes") throw Error("Confirm the assignment preview.");
  const department=id.parse(form.get("department"));
  const reps = [...new Set(z.array(id).min(1).max(100).parse(form.getAll("rep")))];
  const ids = [...new Set(z.array(id).min(1).max(100).parse(form.getAll("lead")))].sort();
  await db.transaction(async tx => {
    const recipients = await tx.execute(sql`select m.rep_id from sales_memberships m
      join users u on u.id=m.rep_id join user_roles ur on ur.user_id=u.id join roles r on r.id=ur.role_id
      where u.is_active and not exists(select 1 from people_profiles p where p.user_id=u.id and p.employment_status='terminated') and r.slug in ('sales','sales_rep') and m.rep_id in (${sql.join(reps.map(rep=>sql`${rep}::uuid`),sql`, `)}) for share of m,u,ur`);
    if(recipients.rowCount !== reps.length) throw new Error("Choose active reps with a team membership.");
    for (const [index,lead] of ids.entries()) {
      const rep = reps[index % reps.length];
      const result = await tx.execute(sql`update leads set owner_id=${rep},updated_at=now()
        where id=${lead} and (${salesAccess(actor.roles).founder} or exists(select 1 from user_departments ud where ud.department_id=leads.department_id and ud.user_id=${actor.userId})) and exists(select 1 from sales_memberships m join user_departments md on md.user_id=m.manager_id
          where m.rep_id=${rep} and md.department_id=leads.department_id)
        and (not exists(select 1 from user_departments rd where rd.user_id=${rep}) or
             exists(select 1 from user_departments rd where rd.user_id=${rep} and rd.department_id=leads.department_id))
        and department_id=${department} and ${availableForAssignment()} returning id`);
      if(!result.rowCount) throw new Error("Assignment changed. Refresh the inbox and try again.");
      await tx.execute(sql`insert into sales_assignment_history(lead_id,rep_id,assigned_by) values(${lead},${rep},${actor.userId})`);
    }
  });
  revalidatePath("/dashboard");
}
export async function recordPayout(form: FormData) {
  const actor = await requireActor();
  if (!salesAccess(actor.roles).head || (!salesAccess(actor.roles).founder && (await db.execute(sql`select 1 from departments d where not exists(select 1 from user_departments ud where ud.user_id=${actor.userId} and ud.department_id=d.id) limit 1`)).rowCount)) throw new Error("Only the Sales Head can record payouts.");
  const rep = id.parse(form.get("rep")), currency = currencyCode.parse(form.get("currency"));
  const reference = z.string().trim().min(1).max(120).parse(form.get("reference"));
  const amount = decimal.parse(form.get("amount"));
  const digits = new Intl.NumberFormat("en",{style:"currency",currency}).resolvedOptions().maximumFractionDigits ?? 2;
  const [whole, fraction=""] = amount.split(".");
  if(fraction.length>digits) throw new Error("Too many decimal places for this currency.");
  const minor = BigInt(whole + fraction.padEnd(digits,"0")).toString();
  await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${rep+currency},0))`);
    const existing = await tx.execute(sql`select amount_minor from sales_payouts where rep_id=${rep} and currency=${currency} and reference=${reference}`);
    if(existing.rows.length) {
      if(String(existing.rows[0].amount_minor)!==minor) throw new Error("This reference already has a different amount.");
      return;
    }
    const result = await tx.execute(sql`insert into sales_payouts(rep_id,currency,amount_minor,reference,paid_by)
      select ${rep},${currency},${minor}::numeric,${reference},${actor.userId}
      where ${minor}::numeric>0 and ${minor}::numeric <=
        (select coalesce(sum(earned_minor),0) from sales_closing_totals where rep_id=${rep} and currency=${currency}) -
        (select coalesce(sum(amount_minor),0) from sales_payouts where rep_id=${rep} and currency=${currency}) returning id`);
    if(!result.rowCount) throw new Error("Amount exceeds available commission or is zero.");
  });
  revalidatePath("/dashboard");
}
