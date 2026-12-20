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

export interface Env {
  ENVIRONMENT?: string;
  PIXUS_MEMORY_DB: {
    prepare: (query: string) => { first: () => Promise<unknown> };
  };
  PIXUS_CONFIG_KV: {
    get: (key: string) => Promise<string | null>;
    put?: (key: string, value: string) => Promise<void>;
  };
}

// Server-side verified credential -> Identity map (never trust caller-supplied tenantId)
const VERIFIED_TOKENS: Record<string, Identity> = {
  'pixus-staging-token-a': {
    tenantId: 'tenant-a',
    workspaceId: 'ws-1',
    id: 'user-a1',
    subject: 'staging-user-a',
    role: 'admin',
    scopes: ['memory:read', 'memory:write', 'workflow:run', 'discovery:manage'],
    active: true,
  },
  'pixus-staging-token-b': {
    tenantId: 'tenant-b',
    workspaceId: 'ws-1',
    id: 'user-b1',
    subject: 'staging-user-b',
    role: 'admin',
    scopes: ['memory:read', 'memory:write', 'workflow:run', 'discovery:manage'],
    active: true,
  },
};

const memoryStore = new TenantMemoryStore();
const workflowEngine = new DurableWorkflowEngine();
const discoveryEngine = new CapabilityDiscoveryEngine();

async function authenticateRequest(request: Request, env: Env): Promise<Identity> {
  const auth = request.headers.get('Authorization');
  if (!auth || !auth.startsWith('Bearer ')) {
    throw new GovernanceError('UNAUTHENTICATED', 'Authentication required');
  }
  const token = auth.slice('Bearer '.length).trim();
  const staticIdentity = VERIFIED_TOKENS[token];
  if (staticIdentity) {
    assertAuthenticated(staticIdentity);
    return staticIdentity;
  }
  const kvRaw = await env.PIXUS_CONFIG_KV.get(`token:${token}`);
  if (kvRaw) {
    const parsed = JSON.parse(kvRaw) as Identity;
    assertAuthenticated(parsed);
    return parsed;
  }
  throw new GovernanceError('UNAUTHENTICATED', 'Invalid or expired token');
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
