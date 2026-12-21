export type ConnectionState = 'connected' | 'discoverable' | 'disconnected' | 'unavailable';
export type OperationClass = 'read' | 'write' | 'destructive';

export interface AdapterEntry {
  id: string;
  provider: string;
  productName: string;
  officialSource: string;
  operations: string[];
  connectionState: ConnectionState;
  authMethod: 'oauth2_pkce' | 'oidc' | 'api_token' | 'mcp' | 'cli' | 'none';
  grantedScopes: string[];
  tenantSupport: boolean;
  operationClass: OperationClass[];
  dataClasses: string[];
  rateLimits: string;
  healthLastVerified: string | null;
  requiredApprovals: string[];
  fallbackProcedure: string;
}

export const PIXUS_ADAPTER_REGISTRY: readonly AdapterEntry[] = [
  {
    id: 'pixus-mcp-server',
    provider: 'Pixus',
    productName: 'Pixus Remote MCP Connector',
    officialSource: 'https://modelcontextprotocol.io/',
    operations: ['pixus_auth_status', 'pixus_memory_search', 'pixus_memory_write', 'pixus_workflow_status', 'pixus_capability_discovery'],
    connectionState: 'connected',
    authMethod: 'oauth2_pkce',
    grantedScopes: ['pixus:read', 'pixus:write', 'pixus:discovery'],
    tenantSupport: true,
    operationClass: ['read', 'write'],
    dataClasses: ['memory_nodes', 'discovery_proposals'],
    rateLimits: 'Worker isolate limits',
    healthLastVerified: '2026-12-20T23:08:22Z',
    requiredApprovals: ['OAuth user consent'],
    fallbackProcedure: 'Revoke token in D1 auth_tokens',
  },
  {
    id: 'cloudflare-d1-kv',
    provider: 'Cloudflare',
    productName: 'Cloudflare Workers, D1 & KV',
    officialSource: 'https://developers.cloudflare.com/',
    operations: ['d1_query', 'kv_get', 'kv_put'],
    connectionState: 'connected',
    authMethod: 'api_token',
    grantedScopes: ['workers:write', 'd1:write', 'kv:write'],
    tenantSupport: true,
    operationClass: ['read', 'write'],
    dataClasses: ['auth_tokens', 'onboarding_sessions', 'sessions'],
    rateLimits: 'Cloudflare Workers Free/Paid tier',
    healthLastVerified: '2026-12-20T23:08:22Z',
    requiredApprovals: ['Explicit staging/prod deployment approval'],
    fallbackProcedure: 'wrangler rollback',
  },
  {
    id: 'github-cli',
    provider: 'GitHub',
    productName: 'GitHub CLI & REST API',
    officialSource: 'https://cli.github.com/',
    operations: ['repo_read', 'pr_create', 'issue_list'],
    connectionState: 'discoverable',
    authMethod: 'cli',
    grantedScopes: ['repo', 'read:org', 'gist'],
    tenantSupport: false,
    operationClass: ['read', 'write'],
    dataClasses: ['source_code', 'issues'],
    rateLimits: '5,000 req/hr authenticated',
    healthLastVerified: null,
    requiredApprovals: ['User approval for repo writes'],
    fallbackProcedure: 'gh auth logout',
  },
  {
    id: 'google-workspace',
    provider: 'Google',
    productName: 'Google Workspace (OIDC / Calendar / Gmail)',
    officialSource: 'https://developers.google.com/workspace',
    operations: ['oidc_login'],
    connectionState: 'discoverable',
    authMethod: 'oidc',
    grantedScopes: ['openid', 'email', 'profile'],
    tenantSupport: true,
    operationClass: ['read'],
    dataClasses: ['identity_claims'],
    rateLimits: 'Google OAuth quotas',
    healthLastVerified: null,
    requiredApprovals: ['User OAuth consent'],
    fallbackProcedure: 'Revoke OAuth grant in Google Account',
  },
  {
    id: 'pickko-execution-engine',
    provider: 'Pickko',
    productName: 'Pickko Execution Engine (Core / Computer / Connect)',
    officialSource: 'https://github.com/zobaed-islam/pixus-automation',
    operations: ['submit_task', 'get_task_status', 'get_task_plan', 'pause_task', 'resume_task', 'cancel_task', 'approve_action', 'search_memory', 'get_artifacts', 'inspect_browser', 'get_execution_logs'],
    connectionState: 'discoverable',
    authMethod: 'mcp',
    grantedScopes: ['pickko:execute', 'pickko:read', 'pickko:approve'],
    tenantSupport: true,
    operationClass: ['read', 'write'],
    dataClasses: ['task_graphs', 'artifacts', 'execution_logs'],
    rateLimits: 'Bounded concurrency & budget ceilings',
    healthLastVerified: null,
    requiredApprovals: ['Human approval for irreversible/external actions'],
    fallbackProcedure: 'Pause task and preserve D1/R2 checkpoint',
  },
  {
    id: 'obsidian-memory-vault',
    provider: 'Obsidian',
    productName: 'Obsidian Memory Vault (Workplace Sync)',
    officialSource: 'https://obsidian.md/',
    operations: ['obsidian_list_notes', 'obsidian_read_note', 'obsidian_search_notes', 'obsidian_write_note'],
    connectionState: 'discoverable',
    authMethod: 'mcp',
    grantedScopes: ['vault:read', 'vault:write'],
    tenantSupport: true,
    operationClass: ['read', 'write'],
    dataClasses: ['workplace_memory', 'knowledge_graph', 'vault_notes'],
    rateLimits: 'Local / MCP bridge limits',
    healthLastVerified: null,
    requiredApprovals: ['User approval for vault writes'],
    fallbackProcedure: 'Disconnect Obsidian MCP bridge',
  },
  {
    id: 'chatgpt-third-party-connectors',
    provider: 'External SaaS',
    productName: 'Notion / Figma / Canva / Firecrawl / Exa / Obsidian',
    officialSource: 'CHATGPT_CAPABILITY_CATALOG.md',
    operations: [],
    connectionState: 'disconnected',
    authMethod: 'none',
    grantedScopes: [],
    tenantSupport: true,
    operationClass: ['read'],
    dataClasses: ['external_documents'],
    rateLimits: 'Provider-specific',
    healthLastVerified: null,
    requiredApprovals: ['Official API key or MCP server authorization'],
    fallbackProcedure: 'Disconnect adapter',
  },
];

export function listAdaptersByState(state?: ConnectionState): AdapterEntry[] {
  if (!state) return [...PIXUS_ADAPTER_REGISTRY];
  return PIXUS_ADAPTER_REGISTRY.filter((a) => a.connectionState === state);
}
