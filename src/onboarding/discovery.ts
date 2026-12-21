import type { OnboardingSession } from './engine.js';

export type RecommendationClass = 'Already Available' | 'Recommended' | 'Optional' | 'Not Suitable';

export interface VerifiedCapability {
  id: string;
  name: string;
  category: 'cli' | 'mcp' | 'api' | 'infra' | 'model' | 'automation';
  classification: RecommendationClass;
  connectionStatus: 'not_connected';
  score: number;
  officialSource: string;
  maintainer: string;
  latestVersion: string;
  maintenanceActivity: 'active' | 'stable' | 'low';
  license: string;
  commercialPermission: boolean;
  securityAndPrivacy: string;
  osCompatibility: string[];
  hardwareRequirements: string;
  interfaces: { api: boolean; cli: boolean; mcp: boolean };
  pricing: string;
  resourceRequirements: string;
  integrationDifficulty: 'low' | 'medium' | 'high';
  rollbackPlan: string;
  rationale: string;
}

export interface IntegrationPlan {
  sessionId: string;
  edition: 'personal' | 'customer';
  systemArchitecture: string;
  recommendedToolStack: Array<{ name: string; classification: RecommendationClass; status: 'recommended_not_connected' }>;
  workflowMap: Array<{ trigger: string; step: string; approvalRequired: boolean }>;
  permissionModel: {
    autonomySummary: string;
    requireExplicitApprovalFor: string[];
  };
  prioritizedRoadmap: Array<{ phase: number; title: string; action: string }>;
}

const CAPABILITY_CATALOG: Array<Omit<VerifiedCapability, 'classification' | 'connectionStatus' | 'score' | 'rationale'> & {
  keywords: string[];
  duplicateTerms: string[];
}> = [
  {
    id: 'cloudflare-workers-d1',
    name: 'Cloudflare Workers + D1',
    category: 'infra',
    officialSource: 'https://developers.cloudflare.com/workers/',
    maintainer: 'Cloudflare, Inc.',
    latestVersion: 'wrangler 4.x',
    maintenanceActivity: 'active',
    license: 'Apache-2.0 (Wrangler CLI) / SaaS',
    commercialPermission: true,
    securityAndPrivacy: 'Edge isolate isolation, D1 first-primary sessions, query-string redaction.',
    osCompatibility: ['windows', 'macos', 'linux'],
    hardwareRequirements: 'Cloud-hosted; local dev requires Node.js 20+',
    interfaces: { api: true, cli: true, mcp: false },
    pricing: 'Free tier available; paid Workers/D1 usage-based',
    resourceRequirements: 'Low local footprint',
    integrationDifficulty: 'low',
    rollbackPlan: 'wrangler rollback + D1 migration down/backup',
    keywords: ['cloud', 'worker', 'd1', 'api', 'staging', 'remote'],
    duplicateTerms: ['cloudflare', 'wrangler'],
  },
  {
    id: 'github-cli-actions',
    name: 'GitHub CLI & Actions',
    category: 'cli',
    officialSource: 'https://cli.github.com/',
    maintainer: 'GitHub, Inc.',
    latestVersion: '2.x',
    maintenanceActivity: 'active',
    license: 'MIT',
    commercialPermission: true,
    securityAndPrivacy: 'Scoped OAuth / fine-grained PATs; local keyring storage.',
    osCompatibility: ['windows', 'macos', 'linux'],
    hardwareRequirements: 'Minimal (<100MB RAM)',
    interfaces: { api: true, cli: true, mcp: true },
    pricing: 'Free for public repos; free tier for private Actions',
    resourceRequirements: 'Minimal',
    integrationDifficulty: 'low',
    rollbackPlan: 'Revoke PAT/OAuth token and disable workflow YAML',
    keywords: ['git', 'github', 'ci', 'cd', 'code', 'repo', 'engineer', 'dev'],
    duplicateTerms: ['gh ', 'github cli'],
  },
  {
    id: 'ollama-local-llm',
    name: 'Ollama Local LLM Runtime',
    category: 'model',
    officialSource: 'https://ollama.com/',
    maintainer: 'Ollama',
    latestVersion: '0.5.x',
    maintenanceActivity: 'active',
    license: 'MIT',
    commercialPermission: true,
    securityAndPrivacy: '100% local inference; zero external data egress.',
    osCompatibility: ['windows', 'macos', 'linux'],
    hardwareRequirements: '8GB+ RAM (16GB+ or GPU recommended)',
    interfaces: { api: true, cli: true, mcp: false },
    pricing: 'Free / Open Source',
    resourceRequirements: 'High RAM/VRAM during inference',
    integrationDifficulty: 'medium',
    rollbackPlan: 'Stop ollama service and remove local model weights',
    keywords: ['local', 'llm', 'privacy', 'offline', 'free', 'budget'],
    duplicateTerms: ['ollama'],
  },
  {
    id: 'playwright-e2e',
    name: 'Playwright Automation & E2E',
    category: 'automation',
    officialSource: 'https://playwright.dev/',
    maintainer: 'Microsoft',
    latestVersion: '1.50.x',
    maintenanceActivity: 'active',
    license: 'Apache-2.0',
    commercialPermission: true,
    securityAndPrivacy: 'Isolated browser contexts; no shared user profile cookies.',
    osCompatibility: ['windows', 'macos', 'linux'],
    hardwareRequirements: '2GB+ RAM for headless Chromium',
    interfaces: { api: true, cli: true, mcp: true },
    pricing: 'Free / Open Source',
    resourceRequirements: 'Moderate RAM',
    integrationDifficulty: 'low',
    rollbackPlan: 'Uninstall npm package and remove browser binaries',
    keywords: ['test', 'e2e', 'browser', 'scrape', 'web', 'qa'],
    duplicateTerms: ['playwright'],
  },
  {
    id: 'pixus-mcp-connector',
    name: 'Pixus Remote MCP Connector',
    category: 'mcp',
    officialSource: 'https://modelcontextprotocol.io/',
    maintainer: 'Pixus Platform',
    latestVersion: '3.1.0',
    maintenanceActivity: 'active',
    license: 'MIT',
    commercialPermission: true,
    securityAndPrivacy: 'OAuth 2.1 + PKCE S256, SHA-256 hashed D1 tokens, tenant-scoped.',
    osCompatibility: ['windows', 'macos', 'linux'],
    hardwareRequirements: 'Cloudflare Worker / Node.js',
    interfaces: { api: true, cli: false, mcp: true },
    pricing: 'Included in Pixus',
    resourceRequirements: 'Negligible',
    integrationDifficulty: 'low',
    rollbackPlan: 'Revoke OAuth token in D1 auth_tokens',
    keywords: ['mcp', 'chatgpt', 'claude', 'cursor', 'connector', 'agent'],
    duplicateTerms: ['pixus mcp'],
  },
];

export function discoverAndRankCapabilities(session: OnboardingSession): VerifiedCapability[] {
  const existingText = (
    (session.answers.core_existing_software?.value ?? '') +
    ' ' +
    (session.answers.core_integrations?.value ?? '')
  ).toLowerCase();

  const allText = Object.values(session.answers)
    .filter((a) => !a.notApplicable)
    .map((a) => a.value.toLowerCase())
    .join(' ');

  const envText = (session.answers.core_execution_env?.value ?? 'windows').toLowerCase();
  const budgetText = (session.answers.core_autonomy_budget?.value ?? '').toLowerCase();

  const results: VerifiedCapability[] = CAPABILITY_CATALOG.map((item) => {
    const alreadyHas = item.duplicateTerms.some((term) => existingText.includes(term));
    const keywordHits = item.keywords.filter((kw) => allText.includes(kw)).length;

    let score = 40 + Math.min(45, keywordHits * 12);
    if (item.interfaces.mcp) score += 5;
    if (item.commercialPermission) score += 5;
    if (budgetText.includes('free') && item.pricing.toLowerCase().includes('free')) score += 5;

    // Check OS compatibility if specified
    const osMismatch =
      (envText.includes('linux') && !item.osCompatibility.includes('linux')) ||
      (envText.includes('mac') && !item.osCompatibility.includes('macos')) ||
      (envText.includes('windows') && !item.osCompatibility.includes('windows'));

    let classification: RecommendationClass = 'Optional';
    let rationale = 'Complementary capability matching your workflow.';

    if (osMismatch) {
      classification = 'Not Suitable';
      score = 10;
      rationale = 'Incompatible with your stated execution OS.';
    } else if (alreadyHas) {
      classification = 'Already Available';
      rationale = 'Detected in your existing software/integrations; no duplicate install needed.';
    } else if (score >= 65) {
      classification = 'Recommended';
      rationale = `High relevance (${keywordHits} workflow matches) with ${item.license} license and ${item.integrationDifficulty} integration effort.`;
    }

    const { keywords: _k, duplicateTerms: _d, ...rest } = item;
    return {
      ...rest,
      classification,
      connectionStatus: 'not_connected',
      score: Math.min(100, score),
      rationale,
    };
  });

  return results.sort((a, b) => b.score - a.score);
}

export function buildIntegrationPlan(
  session: OnboardingSession,
  recommendations: VerifiedCapability[]
): IntegrationPlan {
  const autonomySummary =
    session.answers.core_autonomy_budget?.value || 'Explicit user approval required for installs, writes, and spend.';

  return {
    sessionId: session.sessionId,
    edition: session.edition,
    systemArchitecture:
      session.edition === 'personal'
        ? 'Personal Edition: Cloudflare Worker + D1 + Remote MCP Connector with owner-configured local/cloud split.'
        : 'Customer Edition: Isolated tenant-scoped Cloudflare Worker + D1 + Remote MCP Connector (zero shared owner data).',
    recommendedToolStack: recommendations
      .filter((r) => r.classification === 'Recommended' || r.classification === 'Already Available')
      .map((r) => ({
        name: r.name,
        classification: r.classification,
        status: 'recommended_not_connected',
      })),
    workflowMap: [
      { trigger: 'User Request', step: 'Evaluate policy & tenant scope', approvalRequired: false },
      { trigger: 'Capability Gap', step: 'Propose verified tool via UAG', approvalRequired: true },
      { trigger: 'Approved Action', step: 'Execute via MCP/API within budget cap', approvalRequired: true },
    ],
    permissionModel: {
      autonomySummary,
      requireExplicitApprovalFor: [
        'Software installation',
        'Account/OAuth connection',
        'Private data access',
        'Paid API spend',
        'Permission grants',
      ],
    },
    prioritizedRoadmap: [
      { phase: 1, title: 'Accept Onboarding Profile', action: 'Review and approve this integration plan.' },
      { phase: 2, title: 'Connect Approved Tools', action: 'Authorize only the Recommended tools you choose.' },
      { phase: 3, title: 'Run First Task', action: 'Execute your primary objective with budget & audit guardrails.' },
    ],
  };
}

export async function enrichWithLiveRegistry(
  recommendations: VerifiedCapability[]
): Promise<VerifiedCapability[]> {
  const pkgMap: Record<string, string> = {
    'cloudflare-workers-d1': 'https://registry.npmjs.org/wrangler/latest',
    'playwright-e2e': 'https://registry.npmjs.org/playwright/latest',
  };
  return Promise.all(
    recommendations.map(async (item) => {
      const url = pkgMap[item.id];
      if (!url) return item;
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
        if (!res.ok) return item;
        const data = (await res.json()) as { version?: string };
        return data.version ? { ...item, latestVersion: data.version } : item;
      } catch {
        return item;
      }
    })
  );
}
