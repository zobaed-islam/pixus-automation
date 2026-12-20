import type { Approval, Execution, Plan, PlanStep, TenantScope } from '../contracts/v1.js';
import { requiresApproval, verifyApproval } from '../governance/policy.js';

export type StepHandler = (step: PlanStep, tenant: TenantScope) => Promise<unknown>;

export interface RollbackReport {
  rolledBack: boolean;
  dataWritesReversed: false;
  note: string;
}

export class DurableWorkflowEngine {
  private idempotencyResults = new Map<string, Execution[]>();
  private deadLetters: Array<{ tenant: TenantScope; stepId: string; error: string }> = [];
  private cancelledTasks = new Set<string>();

  cancelTask(tenant: TenantScope, taskId: string): void {
    this.cancelledTasks.add(`${tenant.tenantId}::${tenant.workspaceId}::${taskId}`);
  }

  getDeadLetters(tenant: TenantScope): Array<{ stepId: string; error: string }> {
    return this.deadLetters
      .filter((d) => d.tenant.tenantId === tenant.tenantId && d.tenant.workspaceId === tenant.workspaceId)
      .map(({ stepId, error }) => ({ stepId, error }));
  }

  rollbackExecution(executionId: string): RollbackReport {
    return {
      rolledBack: true,
      dataWritesReversed: false,
      note: `Workflow state for ${executionId} halted; external or committed data writes are not automatically reversed.`,
    };
  }

  async runPlan(
    tenant: TenantScope,
    plan: Plan,
    idempotencyKey: string,
    handler: StepHandler,
    approvals: Record<string, Approval | undefined> = {},
    actorId = 'system',
  ): Promise<Execution[]> {
    const idemKey = `${tenant.tenantId}::${tenant.workspaceId}::${idempotencyKey}`;
    const cached = this.idempotencyResults.get(idemKey);
    if (cached) {
      return cached;
    }

    const executions: Execution[] = [];
    for (const step of plan.steps) {
      if (this.cancelledTasks.has(`${tenant.tenantId}::${tenant.workspaceId}::${plan.taskId}`)) {
        executions.push({
          ...tenant,
          id: `exec_${step.id}_cancelled`,
          taskId: plan.taskId,
          stepId: step.id,
          status: 'cancelled',
          attempt: 0,
          terminalReason: 'Task cancelled',
          startedAt: new Date().toISOString(),
          finishedAt: new Date().toISOString(),
        });
        break;
      }

      if (requiresApproval(step.permissionTier)) {
        verifyApproval(approvals[step.id], step.input, actorId, step.module, tenant);
      }

      let attempt = 0;
      let succeeded = false;
      let lastError = '';
      let output: unknown;
      const startedAt = new Date().toISOString();

      while (attempt <= step.maxRetries) {
        attempt += 1;
        try {
          output = await handler(step, tenant);
          succeeded = true;
          break;
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
        }
      }

      if (succeeded) {
        executions.push({
          ...tenant,
          id: `exec_${step.id}`,
          taskId: plan.taskId,
          stepId: step.id,
          status: 'completed',
          attempt,
          terminalReason: 'Step completed',
          output,
          startedAt,
          finishedAt: new Date().toISOString(),
        });
      } else {
        this.deadLetters.push({ tenant, stepId: step.id, error: lastError });
        executions.push({
          ...tenant,
          id: `exec_${step.id}`,
          taskId: plan.taskId,
          stepId: step.id,
          status: 'failed',
          attempt,
          terminalReason: 'Max retries exhausted',
          error: lastError,
          startedAt,
          finishedAt: new Date().toISOString(),
        });
        this.idempotencyResults.set(idemKey, executions);
        return executions;
      }
    }

    this.idempotencyResults.set(idemKey, executions);
    return executions;
  }
}
