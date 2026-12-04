import type { AuthorizationActor } from "@/lib/authorization/policy";
import { ROLE_SLUGS } from "@/lib/authorization/roles";

const globalCrmRoles = new Set<string>([ROLE_SLUGS.OWNER_ADMIN, ROLE_SLUGS.FOUNDER, ROLE_SLUGS.READ_ONLY_AUDITOR]);

export type CrmScope =
  | { kind: "global" }
  | { kind: "department"; departmentIds: string[]; convertedClientsOnly?: boolean }
  | { kind: "owner"; userId: string; convertedClientsOnly?: boolean };

export type CrmAuditWriter = (event: {
  actorUserId: string;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  outcome: "success" | "failure";
  metadata?: Record<string, unknown>;
}) => Promise<void>;

export function getCrmScope(actor: AuthorizationActor): CrmScope {
  if (!actor.roles.some(role => role === "founder" || role === "owner_admin") && actor.roles.some(role => role === "sales_head" || role === "sales_manager")) {
    return {kind:"department", departmentIds:actor.departmentIds, convertedClientsOnly:true};
  }
  if (!actor.roles.some(role => role === "founder" || role === "owner_admin") &&
      actor.roles.some(role => role === "sales" || role === "sales_rep")) {
    return {kind:"owner", userId:actor.userId, convertedClientsOnly:true};
  }
  if (actor.roles.some((role) => globalCrmRoles.has(role))) {
    return { kind: "global" };
  }

  if (actor.roles.includes(ROLE_SLUGS.DEPARTMENT_LEAD)) {
    return { kind: "department", departmentIds: actor.departmentIds };
  }

  return { kind: "owner", userId: actor.userId };
}

export function canAssignCrmRecord(actor: AuthorizationActor, ownerId: string | null, departmentId: string | null) {
  const scope=getCrmScope(actor);
  if(scope.kind==="department" && scope.convertedClientsOnly) return Boolean(departmentId && scope.departmentIds.includes(departmentId));
  if (!ownerId || ownerId === actor.userId) {
    return true;
  }

  if (actor.roles.includes("sales_manager") || actor.roles.includes("sales_head") || actor.roles.includes(ROLE_SLUGS.OWNER_ADMIN) || actor.roles.includes(ROLE_SLUGS.FOUNDER)) {
    return true;
  }

  return actor.roles.includes(ROLE_SLUGS.DEPARTMENT_LEAD) && Boolean(departmentId && actor.departmentIds.includes(departmentId));
}

export function normalizePage(page: number, pageSize: number) {
  return {
    page: Math.max(1, page),
    pageSize: Math.min(100, Math.max(1, pageSize)),
  };
}
