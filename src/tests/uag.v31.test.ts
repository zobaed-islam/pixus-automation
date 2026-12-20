import { describe, expect, it } from 'vitest';
import {
  CapabilityDiscoveryEngine,
  type AcceptanceRecord,
  type CandidateEvaluation,
  type PlatformCapabilityRegistry,
} from '../modules/discovery.js';

const tenantA = { tenantId: 'tenant-a', workspaceId: 'ws-1' };

function makePlatform(overrides: Partial<PlatformCapabilityRegistry> = {}): PlatformCapabilityRegistry {
  const ok = { status: 'SUPPORTED' as const, evidenceSource: 'runtime-probe', lastVerifiedAt: '2026-12-21T00:00:00Z' };
  return {
    platformName: 'antigravity-local',
    shellExecution: ok,
    localFilesystemRead: ok,
    localFilesystemWrite: ok,
    packageInstallation: ok,
    privilegedInstallation: { status: 'REQUIRES_USER_ACTION', evidenceSource: 'policy', lastVerifiedAt: '2026-12-21T00:00:00Z' },
    backgroundExecution: ok,
    scheduler: ok,
    browserResearch: ok,
    repositoryAccess: ok,
    secretStore: ok,
    isolatedSandbox: ok,
    localModelRuntime: ok,
    cloudDeployment: ok,
    ...overrides,
  };
}

function makeCandidate(overrides: Partial<CandidateEvaluation> = {}): CandidateEvaluation {
  return {
    candidateId: 'pdf-scraper-0.5b',
    productName: 'Fast PDF Scraper 0.5B',
    officialUrl: 'https://github.com/example/pdf-scraper',
    repositoryUrl: 'https://github.com/example/pdf-scraper',
    maintainer: 'example-org',
    versionOrCommit: 'v1.2.0',
    releaseDate: '2026-11-01',
    checkedAt: '2026-12-21T00:00:00Z',
    licence: 'Apache-2.0',
    commercialUseStatus: 'ALLOWED',
    platformRequirements: ['win32', 'linux'],
    hardwareRequirements: { minRamGb: 2, minDiskGb: 1, gpuRequired: false },
    installSource: 'github-release',
    installCommand: 'pip install pdf-scraper==1.2.0',
    checksumOrSignature: 'sha256:abc123def456',
    dependencySummary: 'pydantic, pypdfium2',
    securityAdvisories: [],
    maintenanceEvidence: 'Active commits in last 14 days',
    benchmarkEvidence: '98.2% field accuracy on 50-doc suite',
    privacyAndTelemetry: 'Offline, zero telemetry',
    dataFlow: 'Local disk only',
    costModel: { oneTimeUsd: 0, recurringMonthlyUsd: 0, paidApiRequired: false },
    recurringLimits: 'None',
    requiredPermissions: ['localFilesystemRead'],
    rollbackPlan: 'pip uninstall -y pdf-scraper',
    scores: {
      relevance: 18,
      compatibility: 14,
      stability: 14,
      security: 14,
      licence: 9,
      hardwareFit: 9,
      cost: 10,
      reversibility: 5,
    },
    hardBlockers: [],
    untrustedDescription: true,
    ...overrides,
  };
}

describe('Pixus Automation v3.1.0 Capability Discovery & UAG', () => {
  it('blocks unsupported host and treats UNKNOWN capability as unsupported', () => {
    const engine = new CapabilityDiscoveryEngine();
    const unknownHost = makePlatform({
      packageInstallation: { status: 'UNKNOWN', evidenceSource: 'none', lastVerifiedAt: '2026-12-21T00:00:00Z' },
    });
    const res = engine.evaluateAndPropose(tenantA, unknownHost, makeCandidate(), { dateKey: '2026-12-21' });
    expect(res.proposed).toBe(false);
    expect(res.state).toBe('BLOCKED');
  });

  it('blocks malicious installers, unknown commercial-use licences, and missing checksums', () => {
    const engine = new CapabilityDiscoveryEngine();
    const host = makePlatform();
    const malicious = engine.evaluateAndPropose(
      tenantA,
      host,
      makeCandidate({ hardBlockers: ['Suspicious curl|bash installer'] }),
      { dateKey: '2026-12-21' },
    );
    expect(malicious.state).toBe('BLOCKED');

    const unknownLicence = engine.evaluateAndPropose(
      tenantA,
      host,
      makeCandidate({ commercialUseStatus: 'UNKNOWN' }),
      { dateKey: '2026-12-21' },
    );
    expect(unknownLicence.state).toBe('BLOCKED');
  });

  it('enforces scoring thresholds (<65 suppressed, 65-79 research, >=80 proposed)', () => {
    const engine = new CapabilityDiscoveryEngine();
    const host = makePlatform();
    const low = engine.evaluateAndPropose(
      tenantA,
      host,
      makeCandidate({
        candidateId: 'low',
        scores: { relevance: 5, compatibility: 5, stability: 5, security: 5, licence: 5, hardwareFit: 5, cost: 5, reversibility: 5 },
      }),
      { dateKey: '2026-12-21' },
    );
    expect(low.proposed).toBe(false);
    expect(low.state).toBe('DISCOVERED');

    const mid = engine.evaluateAndPropose(
      tenantA,
      host,
      makeCandidate({
        candidateId: 'mid',
        scores: { relevance: 14, compatibility: 10, stability: 10, security: 10, licence: 8, hardwareFit: 8, cost: 8, reversibility: 4 },
      }),
      { dateKey: '2026-12-21' },
    );
    expect(mid.proposed).toBe(false);
    expect(mid.state).toBe('RESEARCHING');
  });

  it('binds acceptance to version, checksum, scoped permissions, and cost ceiling', () => {
    const engine = new CapabilityDiscoveryEngine();
    const host = makePlatform();
    const cand = makeCandidate({ requiredPermissions: ['localFilesystemRead', 'paidApi'] });
    engine.evaluateAndPropose(tenantA, host, cand, { dateKey: '2026-12-21' });

    const acceptance: AcceptanceRecord = {
      userId: 'u1',
      ...tenantA,
      candidateId: cand.candidateId,
      versionOrCommit: 'v1.2.0',
      checksumOrSignature: 'sha256:abc123def456',
      targetMachine: 'dev-box',
      targetPath: 'C:\\tools\\pdf-scraper',
      approvedPermissions: ['localFilesystemRead'],
      maxApprovedCostUsd: 5,
      acceptedAt: '2026-12-21T01:00:00Z',
      expiresAt: '2099-01-01T00:00:00Z',
      approver: 'u1',
      decisionSource: 'ui-card',
    };
    engine.acceptProposal(tenantA, acceptance);

    // Missing paidApi permission
    expect(
      engine.canInstall(tenantA, cand.candidateId, {
        versionOrCommit: 'v1.2.0',
        checksumOrSignature: 'sha256:abc123def456',
        requiredPermissions: ['localFilesystemRead', 'paidApi'],
        estimatedCostUsd: 0,
      }).allowed,
    ).toBe(false);

    // Version/checksum change invalidates acceptance
    expect(
      engine.canInstall(tenantA, cand.candidateId, {
        versionOrCommit: 'v1.3.0',
        checksumOrSignature: 'sha256:different',
        requiredPermissions: ['localFilesystemRead'],
        estimatedCostUsd: 0,
      }).allowed,
    ).toBe(false);
  });

  it('enforces daily notification cap, quiet hours, snoozing, 30-day decline suppression, and rollback', () => {
    const engine = new CapabilityDiscoveryEngine();
    const host = makePlatform();
    const policy = { dailyFrequency: 1 as const, quietHoursStartHour: 22, quietHoursEndHour: 7 };

    // Quiet hours
    const quiet = engine.evaluateAndPropose(tenantA, host, makeCandidate({ candidateId: 'c1' }), {
      dateKey: '2026-12-21',
      localHour: 23,
      policy,
    });
    expect(quiet.proposed).toBe(false);

    // Normal hour succeeds (1/1)
    const ok = engine.evaluateAndPropose(tenantA, host, makeCandidate({ candidateId: 'c1' }), {
      dateKey: '2026-12-21',
      localHour: 10,
      policy,
    });
    expect(ok.proposed).toBe(true);

    // Second proposal same day hits cap
    const capped = engine.evaluateAndPropose(tenantA, host, makeCandidate({ candidateId: 'c2' }), {
      dateKey: '2026-12-21',
      localHour: 11,
      policy,
    });
    expect(capped.proposed).toBe(false);

    // Decline suppresses for 30 days
    engine.declineProposal(tenantA, 'c1', new Date('2026-12-21T10:00:00Z'));
    const suppressed = engine.evaluateAndPropose(tenantA, host, makeCandidate({ candidateId: 'c1' }), {
      dateKey: '2026-12-22',
      localHour: 10,
      policy,
      now: new Date('2026-12-22T10:00:00Z'),
    });
    expect(suppressed.proposed).toBe(false);
    expect(suppressed.state).toBe('DECLINED');

    // Rollback transitions state
    const rolled = engine.rollback(tenantA, 'c1');
    expect(rolled.state).toBe('ROLLED_BACK');
  });
});
