import assert from "node:assert/strict";
import { test } from "node:test";
import { salesAccess } from "./access";

test("sales managers and head share visibility while payouts are head-only", () => {
  const manager = salesAccess(["sales_manager"]);
  const head = salesAccess(["sales_head"]);
  assert.equal(manager.manage, true);
  assert.equal(head.manage, true);
  assert.equal(manager.head, false);
  assert.equal(head.head, true);
});
test("representatives have operational access only", () => {
  assert.deepEqual(salesAccess(["sales_rep"]), { founder:false, head:false, manage:false, rep:true });
});
test("founders have oversight and auditors and legacy sales cannot open the new register", () => {
  for (const role of ["owner_admin","founder"]) {
    assert.equal(salesAccess([role]).manage,true);
    assert.equal(salesAccess([role]).head,false);
  }
  assert.equal(salesAccess(["sales"]).rep,true);
  for (const role of ["finance","read_only_auditor"]) assert.equal(salesAccess([role]).manage,false);
});

import { getCrmScope } from "../crm/shared/types";
import type { AuthorizationActor } from "@/lib/authorization/policy";
const manager:AuthorizationActor={userId:"manager",roles:["sales_manager"],departmentIds:["design","technology"],email:"",name:null,isActive:true,permissions:[]};
test("sales leaders get an explicit converted-client scope from current departments",()=>{
  for(const role of ["sales_head","sales_manager"]) {
    assert.deepEqual(getCrmScope({...manager,roles:[role]}),{kind:"department",departmentIds:["design","technology"],convertedClientsOnly:true});
    assert.deepEqual(getCrmScope({...manager,roles:[role],departmentIds:[]}),{kind:"department",departmentIds:[],convertedClientsOnly:true});
  }
});
test("a founder with a second sales role retains founder scope",()=>{
  assert.deepEqual(getCrmScope({...manager,roles:["founder","sales_manager"]}),{kind:"global"});
});

test("sales representatives must satisfy both ownership and converted-client visibility", () => {
  for (const roles of [["sales_rep"], ["sales"], ["sales_rep", "read_only_auditor"]]) {
    assert.deepEqual(getCrmScope({...manager, roles}), {kind:"owner", userId:manager.userId, convertedClientsOnly:true});
  }
});
