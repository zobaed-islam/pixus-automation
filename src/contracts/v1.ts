import { z } from 'zod';

export const SCHEMA_VERSION = '1.0.0' as const;

export const TenantScopeSchema = z.object({
  tenantId: z.string().min(1),
  workspaceId: z.string().min(1),
});
export type TenantScope = z.infer<typeof TenantScopeSchema>;

export const RoleSchema = z.enum(['owner', 'admin', 'member', 'viewer', 'service']);
export type Role = z.infer<typeof RoleSchema>;

export const IdentitySchema = TenantScopeSchema.extend({
  id: z.string().min(1),
  subject: z.string().min(1),
  role: RoleSchema,
  scopes: z.array(z.string()),
  active: z.boolean(),
});
export type Identity = z.infer<typeof IdentitySchema>;

export const CredentialSchema = TenantScopeSchema.extend({
  id: z.string().min(1),
  provider: z.string().min(1),
  scopes: z.array(z.string()),
  expiresAt: z.string().datetime(),
  revoked: z.boolean(),
});
export type Credential = z.infer<typeof CredentialSchema>;

export const IntentTypeSchema = z.enum([
  'ANSWER', 'RESEARCH', 'CREATE', 'BUILD', 'PROJECT',
  'PRODUCT', 'AUTOMATE', 'MEMORY', 'AUDIT', 'RECOVER',
]);
export type IntentType = z.infer<typeof IntentTypeSchema>;

export const EffortLevelSchema = z.enum(['LIGHT', 'STANDARD', 'DEEP']);
export type EffortLevel = z.infer<typeof EffortLevelSchema>;

export const PermissionTierSchema = z.enum([
  'READ', 'LOCAL_REVERSIBLE_WRITE', 'EXTERNAL_LOW_IMPACT', 'CONSEQUENTIAL', 'DESTRUCTIVE',
]);
export type PermissionTier = z.infer<typeof PermissionTierSchema>;

export const TaskStatusSchema = z.enum([
  'pending', 'running', 'waiting_approval', 'completed', 'failed', 'cancelled',
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const TaskSchema = TenantScopeSchema.extend({
  id: z.string().min(1),
  goalId: z.string().optional(),
  intent: IntentTypeSchema,
  effort: EffortLevelSchema,
  objective: z.string().min(1),
  status: TaskStatusSchema,
  idempotencyKey: z.string().min(1),
  createdBy: z.string().min(1),
  createdAt: z.string().datetime(),
});
export type Task = z.infer<typeof TaskSchema>;

export const PlanStepSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  module: z.string().min(1),
  permissionTier: PermissionTierSchema,
  input: z.record(z.unknown()),
  maxRetries: z.number().int().min(0).max(5).default(3),
});
export type PlanStep = z.infer<typeof PlanStepSchema>;

export const PlanSchema = TenantScopeSchema.extend({
  id: z.string().min(1),
  taskId: z.string().min(1),
  steps: z.array(PlanStepSchema).min(1),
  createdAt: z.string().datetime(),
});
export type Plan = z.infer<typeof PlanSchema>;

export const ApprovalSchema = TenantScopeSchema.extend({
  id: z.string().min(1),
  executionId: z.string().min(1),
  actorId: z.string().min(1),
  scope: z.string().min(1),
  payloadHash: z.string().length(64),
  expiresAt: z.string().datetime(),
  approvedAt: z.string().datetime().optional(),
  revoked: z.boolean().default(false),
});
export type Approval = z.infer<typeof ApprovalSchema>;

export const ExecutionSchema = TenantScopeSchema.extend({
  id: z.string().min(1),
  taskId: z.string().min(1),
  stepId: z.string().min(1),
  status: TaskStatusSchema,
  attempt: z.number().int().min(0),
  terminalReason: z.string().optional(),
  output: z.unknown().optional(),
  error: z.string().optional(),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime().optional(),
});
export type Execution = z.infer<typeof ExecutionSchema>;

export const MemoryEntityTypeSchema = z.enum([
  'USER', 'TENANT', 'PROJECT', 'GOAL', 'TASK', 'DECISION', 'PREFERENCE',
  'PROMPT', 'TOOL', 'SKILL', 'FILE', 'ARTIFACT', 'RESEARCH', 'SOURCE',
  'WORKFLOW', 'AUTOMATION', 'OUTCOME', 'CLAIM',
]);
export type MemoryEntityType = z.infer<typeof MemoryEntityTypeSchema>;

export const AssertionStatusSchema = z.enum([
  'CONFIRMED', 'OBSERVED', 'USER_REPORTED', 'INFERRED', 'UNKNOWN', 'OUTDATED', 'SUPERSEDED',
]);
export type AssertionStatus = z.infer<typeof AssertionStatusSchema>;

export const MemoryNodeSchema = TenantScopeSchema.extend({
  id: z.string().min(1),
  type: MemoryEntityTypeSchema,
  content: z.string().min(1),
  assertionStatus: AssertionStatusSchema,
  confidence: z.number().min(0).max(1),
  sourceRef: z.string().min(1),
  untrusted: z.boolean().default(true),
  createdAt: z.string().datetime(),
  supersededBy: z.string().optional(),
});
export type MemoryNode = z.infer<typeof MemoryNodeSchema>;

export const AuditEventSchema = TenantScopeSchema.extend({
  id: z.string().min(1),
  actorId: z.string().min(1),
  action: z.string().min(1),
  resourceType: z.string().min(1),
  resourceId: z.string().min(1),
  outcome: z.enum(['allow', 'deny', 'success', 'failure']),
  reason: z.string().optional(),
  timestamp: z.string().datetime(),
});
export type AuditEvent = z.infer<typeof AuditEventSchema>;

export const BudgetSchema = TenantScopeSchema.extend({
  id: z.string().min(1),
  limitUsd: z.number().nonnegative(),
  spentUsd: z.number().nonnegative(),
  hardStop: z.boolean().default(true),
});
export type Budget = z.infer<typeof BudgetSchema>;
