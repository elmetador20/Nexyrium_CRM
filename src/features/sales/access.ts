export function salesAccess(roles: readonly string[]) {
  const founder = roles.some(role => role === "owner_admin" || role === "founder");
  const head = roles.includes("sales_head");
  return { founder, head, manage: founder || head || roles.includes("sales_manager"), rep: roles.includes("sales_rep") || roles.includes("sales") };
}
