import type { TenantScope } from '../contracts/v1.js';
import { assertTenantAccess } from '../governance/policy.js';

export type LifecycleState =
  | 'DISCOVERED'
  | 'RESEARCHING'
  | 'VERIFIED_STABLE'
  | 'PROPOSED'
  | 'ACCEPTED'
  | 'DECLINED'
  | 'DEFERRED'
  | 'INSTALLING'
  | 'INSTALLED'
  | 'TESTED'
  | 'ENABLED'
  | 'BLOCKED'
  | 'ROLLED_BACK';

export type CapabilityStatus = 'SUPPORTED' | 'UNSUPPORTED' | 'UNKNOWN' | 'REQUIRES_USER_ACTION';

export interface CapabilityEvidence {
  status: CapabilityStatus;
  evidenceSource: string;
  lastVerifiedAt: string;
  failureReason?: string;
}

export interface PlatformCapabilityRegistry {
  platformName: string;
  shellExecution: CapabilityEvidence;
  localFilesystemRead: CapabilityEvidence;
  localFilesystemWrite: CapabilityEvidence;
  packageInstallation: CapabilityEvidence;
  privilegedInstallation: CapabilityEvidence;
  backgroundExecution: CapabilityEvidence;
  scheduler: CapabilityEvidence;
  browserResearch: CapabilityEvidence;
  repositoryAccess: CapabilityEvidence;
  secretStore: CapabilityEvidence;
  isolatedSandbox: CapabilityEvidence;
  localModelRuntime: CapabilityEvidence;
  cloudDeployment: CapabilityEvidence;
}

export interface ScoreBreakdown {
  relevance: number; // max 20
  compatibility: number; // max 15
  stability: number; // max 15
  security: number; // max 15
  licence: number; // max 10
  hardwareFit: number; // max 10
  cost: number; // max 10
  reversibility: number; // max 5
}

export interface CandidateEvaluation {
  candidateId: string;
  productName: string;
  officialUrl: string;
  repositoryUrl?: string;
  maintainer: string;
  versionOrCommit: string;
  releaseDate: string;
  checkedAt: string;
  licence: string;
  commercialUseStatus: 'ALLOWED' | 'RESTRICTED' | 'UNKNOWN';
  platformRequirements: string[];
  hardwareRequirements: { minRamGb: number; minDiskGb: number; gpuRequired: boolean };
  installSource: string;
  installCommand: string;
  checksumOrSignature: string;
  dependencySummary: string;
  securityAdvisories: string[];
  maintenanceEvidence: string;
  benchmarkEvidence: string;
  privacyAndTelemetry: string;
  dataFlow: string;
  costModel: { oneTimeUsd: number; recurringMonthlyUsd: number; paidApiRequired: boolean };
  recurringLimits: string;
  requiredPermissions: string[];
  rollbackPlan: string;
  scores: ScoreBreakdown;
  hardBlockers: string[];
  untrustedDescription: true;
}

export interface AcceptanceRecord {
  userId: string;
  tenantId: string;
  workspaceId: string;
  candidateId: string;
  versionOrCommit: string;
  checksumOrSignature: string;
  targetMachine: string;
  targetPath: string;
  approvedPermissions: string[];
  maxApprovedCostUsd: number;
  acceptedAt: string;
  expiresAt: string;
  approver: string;
  decisionSource: string;
}

export interface NotificationPolicy {
  dailyFrequency: 0 | 1 | 2 | 3; // default 1, max 3
  quietHoursStartHour?: number; // 0-23 local
  quietHoursEndHour?: number; // 0-23 local
}

export interface ProposalEntry {
  tenantId: string;
  workspaceId: string;
  candidate: CandidateEvaluation;
  totalScore: number;
  state: LifecycleState;
  acceptance?: AcceptanceRecord;
  declinedAt?: string;
  snoozeUntil?: string;
  createdAt: string;
}

export function computeTotalScore(s: ScoreBreakdown): number {
  return (
    s.relevance +
    s.compatibility +
    s.stability +
    s.security +
    s.licence +
    s.hardwareFit +
    s.cost +
    s.reversibility
  );
}

export function isQuietHour(localHour: number, policy: NotificationPolicy): boolean {
  if (policy.quietHoursStartHour === undefined || policy.quietHoursEndHour === undefined) {
    return false;
  }
  const start = policy.quietHoursStartHour;
  const end = policy.quietHoursEndHour;
  if (start <= end) {
    return localHour >= start && localHour < end;
  }
  return localHour >= start || localHour < end;
}

export class CapabilityDiscoveryEngine {
  private entries = new Map<string, ProposalEntry>();
  private dailyNotificationCount = new Map<string, number>();

  evaluateAndPropose(
    tenant: TenantScope,
    platform: PlatformCapabilityRegistry,
    candidate: CandidateEvaluation,
    options: {
      dateKey: string;
      localHour?: number;
      policy?: NotificationPolicy;
      significantEvidenceChanged?: boolean;
      now?: Date;
    },
  ): { proposed: boolean; state: LifecycleState; reason: string; entry?: ProposalEntry } {
    const now = options.now ?? new Date();
    const policy: NotificationPolicy = options.policy ?? { dailyFrequency: 1 };
    const totalScore = computeTotalScore(candidate.scores);

    // 1. Platform capability check (UNKNOWN is never treated as SUPPORTED)
    if (
      platform.packageInstallation.status !== 'SUPPORTED' ||
      platform.localFilesystemWrite.status !== 'SUPPORTED'
    ) {
      return {
        proposed: false,
        state: 'BLOCKED',
        reason: `Host ${platform.platformName} lacks verified packageInstallation/localFilesystemWrite support`,
      };
    }

    // 2. Hard blockers check
    if (
      candidate.hardBlockers.length > 0 ||
      candidate.commercialUseStatus === 'UNKNOWN' ||
      !candidate.checksumOrSignature ||
      !candidate.rollbackPlan
    ) {
      return {
        proposed: false,
        state: 'BLOCKED',
        reason: `Hard blocker(s): ${candidate.hardBlockers.join('; ') || 'missing commercialUse/checksum/rollback'}`,
      };
    }

    // 3. Score threshold check
    if (totalScore < 65) {
      return { proposed: false, state: 'DISCOVERED', reason: `Score ${totalScore} < 65; suppressed` };
    }
    if (totalScore < 80) {
      return { proposed: false, state: 'RESEARCHING', reason: `Score ${totalScore} in 65-79; research only` };
    }

    // 4. Decline (30-day suppression) & Snooze check
    const k = this.key(tenant, candidate.candidateId);
    const existing = this.entries.get(k);
    if (existing?.state === 'DECLINED' && existing.declinedAt && !options.significantEvidenceChanged) {
      const daysSince = (now.getTime() - new Date(existing.declinedAt).getTime()) / (1000 * 60 * 60 * 24);
      if (daysSince < 30) {
        return { proposed: false, state: 'DECLINED', reason: 'Declined within last 30 days' };
      }
    }
    if (existing?.state === 'DEFERRED' && existing.snoozeUntil) {
      if (now.getTime() < new Date(existing.snoozeUntil).getTime()) {
        return { proposed: false, state: 'DEFERRED', reason: 'Deferred until snooze period ends' };
      }
    }

    // 5. Quiet hours & daily notification cap (max 3/day)
    if (options.localHour !== undefined && isQuietHour(options.localHour, policy)) {
      return { proposed: false, state: 'VERIFIED_STABLE', reason: 'Suppressed during quiet hours' };
    }
    const maxPerDay = Math.min(3, Math.max(0, policy.dailyFrequency));
    const dayKey = `${tenant.tenantId}::${tenant.workspaceId}::${options.dateKey}`;
    const count = this.dailyNotificationCount.get(dayKey) ?? 0;
    if (count >= maxPerDay) {
      return {
        proposed: false,
        state: 'VERIFIED_STABLE',
        reason: `Daily notification limit (${maxPerDay}/day) reached`,
      };
    }

    const entry: ProposalEntry = {
      tenantId: tenant.tenantId,
      workspaceId: tenant.workspaceId,
      candidate: { ...candidate, untrustedDescription: true },
      totalScore,
      state: 'PROPOSED',
      createdAt: now.toISOString(),
    };
    this.entries.set(k, entry);
    this.dailyNotificationCount.set(dayKey, count + 1);
    return { proposed: true, state: 'PROPOSED', reason: 'Proposed for explicit user acceptance', entry };
  }

  acceptProposal(actor: TenantScope, acceptance: AcceptanceRecord): ProposalEntry {
    assertTenantAccess(actor, acceptance);
    const entry = this.requireEntry(actor, acceptance.candidateId);
    if (
      entry.candidate.versionOrCommit !== acceptance.versionOrCommit ||
      entry.candidate.checksumOrSignature !== acceptance.checksumOrSignature
    ) {
      throw new Error('Acceptance version or checksum does not match candidate');
    }
    entry.state = 'ACCEPTED';
    entry.acceptance = acceptance;
    return entry;
  }

  declineProposal(actor: TenantScope, candidateId: string, now = new Date()): ProposalEntry {
    const entry = this.requireEntry(actor, candidateId);
    entry.state = 'DECLINED';
    entry.declinedAt = now.toISOString();
    return entry;
  }

  deferProposal(actor: TenantScope, candidateId: string, snoozeUntil: string): ProposalEntry {
    const entry = this.requireEntry(actor, candidateId);
    entry.state = 'DEFERRED';
    entry.snoozeUntil = snoozeUntil;
    return entry;
  }

  canInstall(
    actor: TenantScope,
    candidateId: string,
    requestedInstall: {
      versionOrCommit: string;
      checksumOrSignature: string;
      requiredPermissions: string[];
      estimatedCostUsd: number;
    },
    now = new Date(),
  ): { allowed: boolean; reason: string } {
    const entry = this.entries.get(this.key(actor, candidateId));
    if (!entry || entry.state !== 'ACCEPTED' || !entry.acceptance) {
      return { allowed: false, reason: 'No accepted proposal found' };
    }
    assertTenantAccess(actor, entry);
    const acc = entry.acceptance;
    if (new Date(acc.expiresAt).getTime() <= now.getTime()) {
      return { allowed: false, reason: 'Acceptance expired' };
    }
    if (
      acc.versionOrCommit !== requestedInstall.versionOrCommit ||
      acc.checksumOrSignature !== requestedInstall.checksumOrSignature
    ) {
      return { allowed: false, reason: 'Version or checksum changed; prior acceptance invalidated' };
    }
    for (const perm of requestedInstall.requiredPermissions) {
      if (!acc.approvedPermissions.includes(perm)) {
        return { allowed: false, reason: `Missing scoped permission: ${perm}` };
      }
    }
    if (requestedInstall.estimatedCostUsd > acc.maxApprovedCostUsd) {
      return { allowed: false, reason: 'Estimated cost exceeds maxApprovedCostUsd' };
    }
    return { allowed: true, reason: 'Scoped acceptance verified' };
  }

  rollback(actor: TenantScope, candidateId: string): ProposalEntry {
    const entry = this.requireEntry(actor, candidateId);
    entry.state = 'ROLLED_BACK';
    return entry;
  }

  private requireEntry(actor: TenantScope, candidateId: string): ProposalEntry {
    const entry = this.entries.get(this.key(actor, candidateId));
    if (!entry) throw new Error(`Proposal ${candidateId} not found`);
    assertTenantAccess(actor, entry);
    return entry;
  }

  private key(tenant: TenantScope, candidateId: string): string {
    return `${tenant.tenantId}::${tenant.workspaceId}::${candidateId}`;
  }
}
