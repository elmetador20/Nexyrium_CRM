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
  for (const role of ["sales","finance","read_only_auditor"]) assert.equal(salesAccess([role]).manage,false);
});
