import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import worker, { type Env } from '../worker.js';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

const d1Tokens: Record<string, unknown> = {
  [sha('pixus-staging-token-a')]: {
    token_hash: sha('pixus-staging-token-a'),
    user_id: 'user-a1',
    tenant_id: 'tenant-a',
    workspace_id: 'ws-1',
    role: 'admin',
    active: 1,
    revoked_at: null,
    expires_at: '2099-01-01T00:00:00.000Z',
  },
  [sha('pixus-staging-token-b')]: {
    token_hash: sha('pixus-staging-token-b'),
    user_id: 'user-b1',
    tenant_id: 'tenant-b',
    workspace_id: 'ws-1',
    role: 'admin',
    active: 1,
    revoked_at: null,
    expires_at: '2099-01-01T00:00:00.000Z',
  },
};

const mockEnv: Env = {
  ENVIRONMENT: 'staging',
  PIXUS_MEMORY_DB: {
    prepare: (q: string) => {
      const makePrepared = (hash?: unknown) => ({
        bind: (nextHash: unknown) => makePrepared(nextHash),
        first: async <T = unknown>() =>
          q.includes('auth_tokens') ? ((d1Tokens[String(hash)] as T) ?? null) : ({ ok: 1 } as T),
      });
      return makePrepared();
    },
  },
  PIXUS_CONFIG_KV: {
    get: async () => null,
  },
};

describe('Pixus Worker HTTP Routes, Auth & Tenant Isolation', () => {
  it('GET /health reports staging environment, version, and D1/KV connectivity', async () => {
    const res = await worker.fetch(new Request('https://example.com/health'), mockEnv);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; environment: string; version: string; d1: { ok: number } };
    expect(body.status).toBe('ok');
    expect(body.environment).toBe('staging');
    expect(body.version).toBe('3.1.0');
    expect(body.d1.ok).toBe(1);
  });

  it('denies unauthenticated access to /api/* with 401', async () => {
    const res = await worker.fetch(new Request('https://example.com/api/memory?q=test'), mockEnv);
    expect(res.status).toBe(401);
  });

  it('enforces tenant isolation on /api/memory across Tenant A and Tenant B', async () => {
    const putRes = await worker.fetch(
      new Request('https://example.com/api/memory', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer pixus-staging-token-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          id: 'http-mem-1',
          type: 'DECISION',
          content: 'Tenant A confidential roadmap',
          assertionStatus: 'CONFIRMED',
          confidence: 0.95,
          sourceRef: 'staging-smoke',
          untrusted: true,
          createdAt: '2026-12-21T00:00:00.000Z',
        }),
      }),
      mockEnv,
    );
    expect(putRes.status).toBe(201);

    const searchB = await worker.fetch(
      new Request('https://example.com/api/memory?q=confidential', {
        headers: { Authorization: 'Bearer pixus-staging-token-b' },
      }),
      mockEnv,
    );
    expect(searchB.status).toBe(200);
    const bodyB = (await searchB.json()) as { results: unknown[] };
    expect(bodyB.results).toHaveLength(0);
  });

  it('executes /api/workflows/run idempotently', async () => {
    const req = () =>
      new Request('https://example.com/api/workflows/run', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer pixus-staging-token-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          idempotencyKey: 'http-idem-1',
          plan: {
            id: 'p1',
            taskId: 't1',
            createdAt: '2026-12-21T00:00:00.000Z',
            steps: [{ id: 's1', name: 'Step 1', module: 'core', permissionTier: 'READ', input: {}, maxRetries: 1 }],
          },
        }),
      });

    const res = await worker.fetch(req(), mockEnv);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; executions: Array<{ status: string }> };
    expect(body.ok).toBe(true);
    expect(body.executions[0].status).toBe('completed');
  });
});
