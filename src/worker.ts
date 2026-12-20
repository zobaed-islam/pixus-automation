import type { Identity, MemoryNode, Plan, TenantScope } from './contracts/v1.js';
import { assertAuthenticated, GovernanceError } from './governance/policy.js';
import { TenantMemoryStore } from './memory/store.js';
import {
  CapabilityDiscoveryEngine,
  type AcceptanceRecord,
  type CandidateEvaluation,
  type PlatformCapabilityRegistry,
} from './modules/discovery.js';
import { DurableWorkflowEngine } from './workflows/engine.js';

export interface D1Prepared {
  bind: (...values: unknown[]) => D1Prepared;
  first: <T = unknown>() => Promise<T | null>;
}

export interface D1Session {
  prepare: (query: string) => D1Prepared;
}

export interface Env {
  ENVIRONMENT?: string;
  PIXUS_MEMORY_DB: D1Session & {
    withSession?: (constraint: string) => D1Session;
  };
  PIXUS_CONFIG_KV: {
    get: (key: string) => Promise<string | null>;
    put?: (key: string, value: string) => Promise<void>;
  };
}

interface AuthTokenRow {
  token_hash: string;
  user_id: string;
  tenant_id: string;
  workspace_id: string;
  role: Identity['role'];
  active: number;
  revoked_at: string | null;
  expires_at: string | null;
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// D1-backed SHA-256 token authentication (no KV authority, no hardcoded tokens)
const memoryStore = new TenantMemoryStore();
const workflowEngine = new DurableWorkflowEngine();
const discoveryEngine = new CapabilityDiscoveryEngine();

async function authenticateRequest(request: Request, env: Env): Promise<Identity> {
  const auth = request.headers.get('Authorization');
  if (!auth || !auth.startsWith('Bearer ')) {
    throw new GovernanceError('UNAUTHENTICATED', 'Authentication required');
  }
  const token = auth.slice('Bearer '.length).trim();
  if (!token) {
    throw new GovernanceError('UNAUTHENTICATED', 'Authentication required');
  }
  const tokenHash = await sha256Hex(token);
  const session = env.PIXUS_MEMORY_DB.withSession
    ? env.PIXUS_MEMORY_DB.withSession('first-primary')
    : env.PIXUS_MEMORY_DB;
  const row = await session
    .prepare(
      'SELECT token_hash, user_id, tenant_id, workspace_id, role, active, revoked_at, expires_at FROM auth_tokens WHERE token_hash = ?',
    )
    .bind(tokenHash)
    .first<AuthTokenRow>();

  if (!row || row.active !== 1) {
    throw new GovernanceError('UNAUTHENTICATED', 'Invalid or inactive token');
  }
  if (row.revoked_at !== null) {
    throw new GovernanceError('UNAUTHENTICATED', 'Token revoked');
  }
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
    throw new GovernanceError('UNAUTHENTICATED', 'Token expired');
  }
  const identity: Identity = {
    id: row.user_id,
    subject: row.user_id,
    tenantId: row.tenant_id,
    workspaceId: row.workspace_id,
    role: row.role,
    scopes: ['memory:read', 'memory:write', 'workflow:run', 'discovery:manage'],
    active: true,
  };
  assertAuthenticated(identity);
  return identity;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/' && request.method === 'GET') {
      return Response.json({
        service: 'pixus-automation-staging',
        version: '3.1.0',
        environment: env.ENVIRONMENT ?? 'staging',
      });
    }

    if (url.pathname === '/health' && request.method === 'GET') {
      const d1Check = await env.PIXUS_MEMORY_DB.prepare('SELECT 1 AS ok').first();
      const kvCheck = await env.PIXUS_CONFIG_KV.get('pixus:health');
      return Response.json({
        status: 'ok',
        environment: env.ENVIRONMENT ?? 'staging',
        version: '3.1.0',
        d1: d1Check,
        kv: kvCheck,
      });
    }

    try {
      const identity = await authenticateRequest(request, env);
      const tenant: TenantScope = {
        tenantId: identity.tenantId,
        workspaceId: identity.workspaceId,
      };

      // Memory: POST /api/memory
      if (url.pathname === '/api/memory' && request.method === 'POST') {
        const body = (await request.json()) as Omit<MemoryNode, 'tenantId' | 'workspaceId'>;
        const saved = memoryStore.put(tenant, { ...body, ...tenant });
        return Response.json({ ok: true, node: saved }, { status: 201 });
      }

      // Memory: GET /api/memory?q=...
      if (url.pathname === '/api/memory' && request.method === 'GET') {
        const q = url.searchParams.get('q') ?? '';
        const results = memoryStore.search(tenant, q);
        return Response.json({ ok: true, results });
      }

      // Memory: GET /api/memory/:id
      if (url.pathname.startsWith('/api/memory/') && request.method === 'GET') {
        const id = url.pathname.slice('/api/memory/'.length);
        const item = memoryStore.get(tenant, id);
        if (!item) return Response.json({ error: 'Not found' }, { status: 404 });
        return Response.json({ ok: true, item });
      }

      // Workflow: POST /api/workflows/run
      if (url.pathname === '/api/workflows/run' && request.method === 'POST') {
        const body = (await request.json()) as { plan: Omit<Plan, 'tenantId' | 'workspaceId'>; idempotencyKey: string };
        const scopedPlan: Plan = { ...body.plan, ...tenant };
        const executions = await workflowEngine.runPlan(
          tenant,
          scopedPlan,
          body.idempotencyKey,
          async (step) => ({ executedStep: step.id, module: step.module }),
          {},
          identity.id,
        );
        return Response.json({ ok: true, executions });
      }

      // Discovery: POST /api/discovery/evaluate
      if (url.pathname === '/api/discovery/evaluate' && request.method === 'POST') {
        const body = (await request.json()) as {
          platform: PlatformCapabilityRegistry;
          candidate: CandidateEvaluation;
          dateKey: string;
        };
        const result = discoveryEngine.evaluateAndPropose(tenant, body.platform, body.candidate, {
          dateKey: body.dateKey,
        });
        return Response.json({ ok: true, result });
      }

      // Discovery: POST /api/discovery/decide
      if (url.pathname === '/api/discovery/decide' && request.method === 'POST') {
        const body = (await request.json()) as {
          decision: 'accept' | 'decline';
          candidateId: string;
          acceptance?: Omit<AcceptanceRecord, 'tenantId' | 'workspaceId' | 'userId'>;
        };
        if (body.decision === 'accept' && body.acceptance) {
          const entry = discoveryEngine.acceptProposal(tenant, {
            ...body.acceptance,
            ...tenant,
            userId: identity.id,
          });
          return Response.json({ ok: true, entry });
        }
        const entry = discoveryEngine.declineProposal(tenant, body.candidateId);
        return Response.json({ ok: true, entry });
      }

      return Response.json({ error: 'Not found' }, { status: 404 });
    } catch (err) {
      if (err instanceof GovernanceError) {
        const status = err.code === 'UNAUTHENTICATED' ? 401 : 403;
        return Response.json({ error: err.message, code: err.code }, { status });
      }
      return Response.json(
        { error: err instanceof Error ? err.message : 'Internal error' },
        { status: 400 },
      );
    }
  },
};
