import { createHash } from 'node:crypto';
import type {
  Approval,
  AuditEvent,
  Budget,
  Credential,
  Identity,
  PermissionTier,
  TenantScope,
} from '../contracts/v1.js';

export class GovernanceError extends Error {
  constructor(
    public readonly code:
      | 'UNAUTHENTICATED'
      | 'TENANT_ISOLATION_VIOLATION'
      | 'CREDENTIAL_INVALID'
      | 'APPROVAL_REQUIRED'
      | 'APPROVAL_INVALID'
      | 'BUDGET_EXHAUSTED',
    message: string,
  ) {
    super(message);
    this.name = 'GovernanceError';
  }
}

export function assertAuthenticated(identity: Identity | null | undefined): asserts identity is Identity {
  if (!identity || !identity.active) {
    throw new GovernanceError('UNAUTHENTICATED', 'Authentication required');
  }
}

export function assertTenantAccess(actor: TenantScope, resource: TenantScope): void {
  if (actor.tenantId !== resource.tenantId || actor.workspaceId !== resource.workspaceId) {
    throw new GovernanceError(
      'TENANT_ISOLATION_VIOLATION',
      `Cross-tenant access denied: actor(${actor.tenantId}/${actor.workspaceId}) != resource(${resource.tenantId}/${resource.workspaceId})`,
    );
  }
}

export function assertCredentialValid(cred: Credential, now = new Date()): void {
  if (cred.revoked) {
    throw new GovernanceError('CREDENTIAL_INVALID', `Credential ${cred.id} is revoked`);
  }
  if (new Date(cred.expiresAt).getTime() <= now.getTime()) {
    throw new GovernanceError('CREDENTIAL_INVALID', `Credential ${cred.id} is expired`);
  }
}

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalize).join(',') + ']';
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return '{' + keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(',') + '}';
}

export function computePayloadHash(payload: unknown): string {
  return createHash('sha256').update(canonicalize(payload)).digest('hex');
}

export function verifyApproval(
  approval: Approval | null | undefined,
  payload: unknown,
  actorId: string,
  scope: string,
  tenant: TenantScope,
  now = new Date(),
): void {
  if (!approval) {
    throw new GovernanceError('APPROVAL_REQUIRED', 'Explicit approval is required');
  }
  assertTenantAccess(tenant, approval);
  if (approval.revoked) {
    throw new GovernanceError('APPROVAL_INVALID', 'Approval has been revoked');
  }
  if (!approval.approvedAt) {
    throw new GovernanceError('APPROVAL_INVALID', 'Approval has not been granted');
  }
  if (approval.actorId !== actorId) {
    throw new GovernanceError('APPROVAL_INVALID', 'Approval actor mismatch');
  }
  if (approval.scope !== scope) {
    throw new GovernanceError('APPROVAL_INVALID', 'Approval scope mismatch');
  }
  if (new Date(approval.expiresAt).getTime() <= now.getTime()) {
    throw new GovernanceError('APPROVAL_INVALID', 'Approval has expired');
  }
  const actualHash = computePayloadHash(payload);
  if (approval.payloadHash !== actualHash) {
    throw new GovernanceError('APPROVAL_INVALID', 'Payload changed; approval invalidated');
  }
}

export function requiresApproval(tier: PermissionTier): boolean {
  return tier === 'CONSEQUENTIAL' || tier === 'DESTRUCTIVE';
}

export function assertBudgetAvailable(budget: Budget, estimatedCostUsd: number): void {
  if (budget.hardStop && budget.spentUsd + estimatedCostUsd > budget.limitUsd) {
    throw new GovernanceError(
      'BUDGET_EXHAUSTED',
      `Budget exhausted: spent=${budget.spentUsd}, estimated=${estimatedCostUsd}, limit=${budget.limitUsd}`,
    );
  }
}

export class AuditLog {
  private events: AuditEvent[] = [];

  record(event: AuditEvent): void {
    this.events.push(event);
  }

  listForTenant(tenant: TenantScope): AuditEvent[] {
    return this.events.filter(
      (e) => e.tenantId === tenant.tenantId && e.workspaceId === tenant.workspaceId,
    );
  }
}
