import { availableForAssignment } from "./lead-privacy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { PgDialect } from "drizzle-orm/pg-core";
import { inventoryRelation } from "./inventory-relation.ts";

test("authorized inventory partitions ownership, protects private links and respects IST month boundaries",()=>{
  const db=new DatabaseSync(":memory:");
  db.exec(`
  create table leads(id text, contact_name text,department_id text,status text,source text,created_at text,archived_at text,converted_at text,owner_id text);
  create table users(id text,is_active integer);
  create table people_profiles(user_id text,employment_status text);
  create table user_departments(user_id text,department_id text);
  create table roles(id text,slug text);
  create table user_roles(user_id text,role_id text);
  create table sales_memberships(rep_id text,manager_id text);
  create table client_leads(client_id text,lead_id text);
  create table sales_converted_clients(client_id text,department_id text);
  create table deals(client_id text,lead_id text);
  insert into users values('rep',1),('founder',1),('inactive',0);
  insert into roles values('r','sales_rep'),('f','founder');
  insert into user_roles values('rep','r'),('founder','f');
  insert into user_departments values('manager','design'),('manager','tech'),('rep','design');
  insert into sales_memberships values('rep','manager');
  insert into client_leads values('private','hidden');
  `);
  const insert=db.prepare("insert into leads values(?, '', ?, 'qualified', '', ?, ?, null, ?)");
  const start="2026-11-30T18:30:00.000Z";
  for(const [id,dep,owner,when] of [
    ["owned","design","rep",start],["unowned","tech",null,"2026-12-31T18:29:59.999Z"],
    ["internal","design","founder","2026-11-30T18:29:59.999Z"],["review","tech","inactive","2026-12-31T18:30:00.000Z"],
    ["hidden","design",null,start],["unknown",null,null,start],["other","hr",null,start],
    ["mismatch","tech","rep",start],["archived","design",null,start]
  ])insert.run(id,dep,when,id==="archived"?start:null,owner);
  const q=new PgDialect().sqlToQuery(inventoryRelation("2026-12-01","manager",false));
  const query=q.sql.replace(/\$(\d+)/g,"?");
  const rows=db.prepare(query+" select id,bucket,fresh from inventory order by id").all(...q.params);
  assert.deepEqual(rows.map(r=>[r.id,r.bucket,r.fresh]),[["internal","internal",0],["mismatch","review",1],["owned","assigned",1],["review","review",0],["unowned","unassigned",1]]);
  for(const dept of ["design","tech"]) {
    const list=db.prepare(query+" select * from inventory where department_id=?").all(...q.params,dept);
    const totals=db.prepare(query+" select count(*) n from inventory where department_id=?").get(...q.params,dept);
    assert.equal(totals?.n,list.length);
  }
  const founderQuery = new PgDialect().sqlToQuery(inventoryRelation("2026-12-01","founder",true));
  const hidden = db.prepare(founderQuery.sql.replace(/\$(\d+)/g,"?") +
    " select bucket from inventory where id='hidden'").get(...founderQuery.params);
  assert.equal(hidden.bucket, "review");
  const guard=new PgDialect().sqlToQuery(availableForAssignment()).sql;
  const update=db.prepare("update leads set owner_id='rep' where id=? and "+guard);
  for(const key of ["owned","internal","hidden","unknown","archived"]) assert.equal(update.run(key).changes,0);
  assert.equal(update.run("unowned").changes,1);
  assert.equal(update.run("unowned").changes,0);
  db.close();
});
