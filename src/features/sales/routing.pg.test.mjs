import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import pg from "pg";

// Supply an empty disposable local database. Never read the application's DATABASE_URL.
test("0015 backfill, scoped routing and parallel allocation", async () => {
  const url = new URL(process.env.SALES_TEST_DATABASE_URL ?? "postgres://localhost/missing");
  assert.ok(["localhost","127.0.0.1"].includes(url.hostname) && url.pathname.endsWith("_test"),
    "Set SALES_TEST_DATABASE_URL to a disposable localhost database ending in _test.");
  const schema = "sales_test_" + randomUUID().replaceAll("-", "");
  const pool = new pg.Pool({connectionString:url.href, max:8, options:"-c search_path="+schema, connectionTimeoutMillis:3000});
  try {
    await pool.query("create schema "+schema);
    await pool.query(`
      create table users(id uuid primary key, is_active boolean default true);
      create table departments(id uuid primary key, slug text);
      create table roles(id uuid primary key, slug text);
      create table user_roles(user_id uuid, role_id uuid);
      create table user_departments(user_id uuid, department_id uuid, primary key(user_id,department_id));
      create table sales_memberships(rep_id uuid primary key, manager_id uuid);
      create table people_profiles(user_id uuid, employment_status text);
      create table clients(id uuid primary key, created_at timestamptz default now());
      create table leads(id uuid primary key default gen_random_uuid(), department_id uuid, owner_id uuid, converted_at timestamptz, status text default 'new', archived_at timestamptz);
      create table deals(id uuid primary key,client_id uuid,lead_id uuid,department_id uuid);
      create table client_leads(client_id uuid,lead_id uuid);
      create table sales_closings(deal_id uuid,rep_id uuid,manager_id uuid);
      create table notifications(recipient_user_id uuid,type text,title text,body text,resource_type text,resource_id uuid,dedupe_key text unique,metadata jsonb);
    `);
    const [head,manager,...reps] = Array.from({length:6},()=>randomUUID());
    const people = [head,manager,...reps];
    const [design,tech] = [randomUUID(),randomUUID()];
    await pool.query("insert into departments values ($1,'design'),($2,'technology')",[design,tech]);
    await pool.query("insert into roles select gen_random_uuid(), unnest(array['sales_head','sales_manager','sales_rep'])");
    for (const [i,id] of people.entries()) {
      await pool.query("insert into users(id) values ($1)",[id]);
      await pool.query("insert into user_roles select $1,id from roles where slug=$2",[id,i===0?"sales_head":i===1?"sales_manager":"sales_rep"]);
    }
    const historical=randomUUID();
    await pool.query("insert into leads(id,department_id) values($1,$2)",[historical,design]);
    const migration=await readFile(new URL("./0015_sales_operations.sql",import.meta.url),"utf8");
    await pool.query(migration);
    await pool.query(migration);
    assert.equal((await pool.query("select * from sales_supervisors")).rowCount,1);
    assert.equal((await pool.query("select * from user_departments")).rowCount,4);
    assert.equal((await pool.query("select * from sales_auto_assignments")).rowCount,0);
    const allocate = async (dept,count) => Promise.all(Array.from({length:count},()=>
      pool.query("insert into leads(department_id) values ($1) returning owner_id",[dept]).then(r=>r.rows[0].owner_id)));
    assert.deepEqual(await allocate(design,1),[null]);
    await pool.query("update sales_routing set weight=1");
    const equal=await allocate(design,100);
    assert.deepEqual(reps.map(rep=>equal.filter(owner=>owner===rep).length),[25,25,25,25]);
    await pool.query("update sales_routing set weight=2 where rep_id=$1 and department_id=$2",[reps[0],design]);
    const weighted=await allocate(design,100);
    assert.deepEqual(reps.map(rep=>weighted.filter(owner=>owner===rep).length),[40,20,20,20]);
    assert.equal((await pool.query("select * from sales_auto_assignments")).rowCount,200);
    await pool.query("insert into user_departments values ($1,$2)",[reps[0],design]);
    await pool.query("update sales_routing set weight=0 where rep_id=$1",[reps[1]]);
    await pool.query("update users set is_active=false where id=$1",[reps[2]]);
    await pool.query("insert into people_profiles values ($1,'terminated')",[reps[3]]);
    assert.deepEqual(await allocate(tech,1),[null]);
    assert.deepEqual(await allocate(design,1),[reps[0]]);
    await pool.query("update sales_routing set open_limit=1 where rep_id=$1",[reps[0]]);
    assert.deepEqual(await allocate(design,1),[null]);
    assert.equal((await pool.query("select owner_id from leads where id=$1",[historical])).rows[0].owner_id,null);
  } finally {
    try { await pool.query("drop schema if exists "+schema+" cascade"); } finally { await pool.end(); }
  }
});

