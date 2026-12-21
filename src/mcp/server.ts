import { z } from 'zod';
import { sha256Hex, generateRandomHex } from '../auth/oidc.js';
import { TenantMemoryStore } from '../memory/store.js';
import { CapabilityDiscoveryEngine } from '../modules/discovery.js';
import {
  CORE_QUESTIONS,
  createOnboardingSession,
  submitOnboardingAnswer,
  type OnboardingSession,
} from '../onboarding/engine.js';
import { buildIntegrationPlan, discoverAndRankCapabilities } from '../onboarding/discovery.js';

export interface D1PreparedLike {
  bind: (...values: unknown[]) => D1PreparedLike;
  first: <T = unknown>() => Promise<T | null>;
  run: () => Promise<unknown>;
}

export interface D1DatabaseLike {
  prepare: (query: string) => D1PreparedLike;
  withSession: (mode: string) => { prepare: (query: string) => D1PreparedLike };
}

export interface McpEnv {
  PIXUS_MEMORY_DB?: D1DatabaseLike;
  ENVIRONMENT?: string;
  VERSION?: string;
}

export interface TokenAuthStatus {
  status: 'connected' | 'expired' | 'revoked' | 'unauthorized';
  userId?: string;
  tenantId?: string;
  expiresAt?: string;
}

const RegisterClientSchema = z.object({
  client_name: z.string().min(1).max(120).default('ChatGPT MCP Client'),
  redirect_uris: z.array(z.string().url()).min(1).max(10),
  grant_types: z.array(z.string()).optional(),
  token_endpoint_auth_method: z.enum(['none', 'client_secret_post']).optional(),
});

function jsonResponse(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...extraHeaders },
  });
}

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function base64UrlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function computePkceS256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64UrlEncode(new Uint8Array(digest));
}

export function handleProtectedResourceMetadata(origin: string): Response {
  return jsonResponse({
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    scopes_supported: ['pixus:read', 'pixus:write', 'pixus:discovery'],
    bearer_methods_supported: ['header'],
  });
}

export function handleAuthorizationServerMetadata(origin: string): Response {
  return jsonResponse({
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    scopes_supported: ['pixus:read', 'pixus:write', 'pixus:discovery'],
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
  });
}

export async function handleOAuthRegister(request: Request, env: McpEnv): Promise<Response> {
  if (!env.PIXUS_MEMORY_DB) {
    return jsonResponse({ error: 'server_error', error_description: 'D1 not configured' }, 500);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'invalid_request', error_description: 'Invalid JSON' }, 400);
  }
  const parsed = RegisterClientSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: 'invalid_client_metadata', details: parsed.error.flatten() }, 400);
  }
  const clientId = `pixus_mcp_${generateRandomHex(12)}`;
  const authMethod = parsed.data.token_endpoint_auth_method ?? 'none';
  const clientSecret = authMethod === 'client_secret_post' ? generateRandomHex(24) : undefined;
  const secretHash = clientSecret ? await sha256Hex(clientSecret) : null;
  const grantTypes = parsed.data.grant_types ?? ['authorization_code'];

  await env.PIXUS_MEMORY_DB.prepare(
    'INSERT INTO oauth_clients (client_id, client_secret_hash, client_name, redirect_uris, grant_types, token_endpoint_auth_method) VALUES (?, ?, ?, ?, ?, ?)'
  )
    .bind(
      clientId,
      secretHash,
      parsed.data.client_name,
      JSON.stringify(parsed.data.redirect_uris),
      JSON.stringify(grantTypes),
      authMethod
    )
    .run();

  return jsonResponse(
    {
      client_id: clientId,
      ...(clientSecret ? { client_secret: clientSecret } : {}),
      client_name: parsed.data.client_name,
      redirect_uris: parsed.data.redirect_uris,
      grant_types: grantTypes,
      token_endpoint_auth_method: authMethod,
    },
    201
  );
}

export async function handleOAuthAuthorize(request: Request, env: McpEnv): Promise<Response> {
  if (!env.PIXUS_MEMORY_DB) {
    return jsonResponse({ error: 'server_error', error_description: 'D1 not configured' }, 500);
  }
  const url = new URL(request.url);
  if (request.method === 'GET') {
    const clientId = url.searchParams.get('client_id') ?? '';
    const redirectUri = url.searchParams.get('redirect_uri') ?? '';
    const responseType = url.searchParams.get('response_type') ?? '';
    const state = url.searchParams.get('state') ?? '';
    const codeChallenge = url.searchParams.get('code_challenge') ?? '';
    const codeChallengeMethod = url.searchParams.get('code_challenge_method') ?? 'S256';
    const scope = url.searchParams.get('scope') ?? 'pixus:read pixus:write pixus:discovery';

    if (responseType !== 'code' || !clientId || !redirectUri || !codeChallenge || codeChallengeMethod !== 'S256') {
      return jsonResponse({ error: 'invalid_request', error_description: 'Missing or invalid OAuth PKCE parameters' }, 400);
    }

    const client = await env.PIXUS_MEMORY_DB.prepare(
      'SELECT client_id, client_name, redirect_uris FROM oauth_clients WHERE client_id = ?'
    )
      .bind(clientId)
      .first<{ client_id: string; client_name: string; redirect_uris: string }>();

    if (!client) {
      return jsonResponse({ error: 'invalid_client', error_description: 'Unknown client_id' }, 400);
    }
    const allowedUris = JSON.parse(client.redirect_uris) as string[];
    if (!allowedUris.includes(redirectUri)) {
      return jsonResponse({ error: 'invalid_request', error_description: 'redirect_uri not registered' }, 400);
    }

    const ghParams = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      state,
      code_challenge: codeChallenge,
      scope,
    });

    return htmlResponse(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Authorize Pixus Connector</title>
<style>body{font-family:'Outfit',system-ui,sans-serif;background:#090909;color:#F0EEE6;display:flex;justify-content:center;align-items:center;min-height:100vh;margin:0}
.card{background:#1A1A1A;border:1px solid #262626;border-radius:12px;padding:28px;max-width:440px;width:100%;text-align:center}
a.gh-btn{display:block;margin-top:18px;padding:12px;border-radius:8px;background:#0047FF;color:#F5F5F5;font-weight:600;text-decoration:none}
</style></head>
<body><div class="card"><h2>Authorize ${client.client_name.replace(/[<>&"]/g, '')}</h2>
<p style="color:#a3a3a3">Grant ChatGPT MCP access to Pixus tools (<code>${scope.replace(/[<>&"]/g, '')}</code>).</p>
<a class="gh-btn" href="/auth/github?${ghParams.toString()}">Continue with GitHub</a>
</div></body></html>`);
  }

  if (request.method === 'POST') {
    const form = await request.formData();
    const clientId = String(form.get('client_id') ?? '');
    const redirectUri = String(form.get('redirect_uri') ?? '');
    const state = String(form.get('state') ?? '');
    const codeChallenge = String(form.get('code_challenge') ?? '');
    const scope = String(form.get('scope') ?? 'pixus:read');
    const pixusToken = String(form.get('pixus_token') ?? '').trim();

    if (!clientId || !redirectUri || !codeChallenge || !pixusToken) {
      return jsonResponse({ error: 'invalid_request' }, 400);
    }

    const tokenHash = await sha256Hex(pixusToken);
    const authRecord = await env.PIXUS_MEMORY_DB.withSession('first-primary')
      .prepare('SELECT user_id, tenant_id, active, revoked_at, expires_at FROM auth_tokens WHERE token_hash = ?')
      .bind(tokenHash)
      .first<{ user_id: string; tenant_id: string; active: number; revoked_at: string | null; expires_at: string | null }>();

    if (
      !authRecord ||
      authRecord.active !== 1 ||
      authRecord.revoked_at !== null ||
      (authRecord.expires_at && Date.parse(authRecord.expires_at) <= Date.now())
    ) {
      return jsonResponse({ error: 'access_denied', error_description: 'Invalid or expired Pixus token' }, 401);
    }

    const code = generateRandomHex(24);
    const codeHash = await sha256Hex(code);
    const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();

    await env.PIXUS_MEMORY_DB.prepare(
      'INSERT INTO oauth_codes (code_hash, client_id, user_id, tenant_id, redirect_uri, scope, code_challenge, code_challenge_method, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
      .bind(codeHash, clientId, authRecord.user_id, authRecord.tenant_id, redirectUri, scope, codeChallenge, 'S256', expiresAt)
      .run();

    const target = new URL(redirectUri);
    target.searchParams.set('code', code);
    if (state) target.searchParams.set('state', state);
    return Response.redirect(target.toString(), 302);
  }

  return jsonResponse({ error: 'method_not_allowed' }, 405);
}

export async function handleOAuthToken(request: Request, env: McpEnv): Promise<Response> {
  if (!env.PIXUS_MEMORY_DB) {
    return jsonResponse({ error: 'server_error', error_description: 'D1 not configured' }, 500);
  }
  const contentType = request.headers.get('content-type') ?? '';
  let params: Record<string, string> = {};
  if (contentType.includes('application/x-www-form-urlencoded')) {
    const form = await request.formData();
    for (const [k, v] of form.entries()) params[k] = String(v);
  } else {
    try {
      params = (await request.json()) as Record<string, string>;
    } catch {
      return jsonResponse({ error: 'invalid_request' }, 400);
    }
  }

  if (params.grant_type === 'refresh_token') {
    const refreshToken = params.refresh_token ?? '';
    if (!refreshToken) return jsonResponse({ error: 'invalid_request' }, 400);
    const refreshHash = await sha256Hex(refreshToken);
    const existing = await env.PIXUS_MEMORY_DB.withSession('first-primary')
      .prepare('SELECT user_id, tenant_id, active, revoked_at, expires_at FROM auth_tokens WHERE token_hash = ?')
      .bind(refreshHash)
      .first<{ user_id: string; tenant_id: string; active: number; revoked_at: string | null; expires_at: string | null }>();
    if (!existing || existing.active !== 1 || existing.revoked_at !== null) {
      return jsonResponse({ error: 'invalid_grant', error_description: 'Refresh token invalid or revoked' }, 400);
    }
    const newAccess = `px_mcp_${generateRandomHex(24)}`;
    const newHash = await sha256Hex(newAccess);
    const expiresIn = 3600;
    const expiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();
    await env.PIXUS_MEMORY_DB.prepare(
      'INSERT INTO auth_tokens (token_hash, user_id, tenant_id, active, expires_at) VALUES (?, ?, ?, 1, ?)'
    )
      .bind(newHash, existing.user_id, existing.tenant_id, expiresAt)
      .run();
    return jsonResponse({
      access_token: newAccess,
      token_type: 'Bearer',
      expires_in: expiresIn,
      refresh_token: refreshToken,
      scope: 'pixus:read pixus:write pixus:discovery',
    });
  }

  if (params.grant_type !== 'authorization_code') {
    return jsonResponse({ error: 'unsupported_grant_type' }, 400);
  }

  const code = params.code ?? '';
  const redirectUri = params.redirect_uri ?? '';
  const clientId = params.client_id ?? '';
  const codeVerifier = params.code_verifier ?? '';
  if (!code || !redirectUri || !clientId || !codeVerifier) {
    return jsonResponse({ error: 'invalid_request' }, 400);
  }

  const codeHash = await sha256Hex(code);
  const record = await env.PIXUS_MEMORY_DB.withSession('first-primary')
    .prepare('SELECT * FROM oauth_codes WHERE code_hash = ?')
    .bind(codeHash)
    .first<{
      code_hash: string;
      client_id: string;
      user_id: string;
      tenant_id: string;
      redirect_uri: string;
      scope: string;
      code_challenge: string;
      expires_at: string;
      used_at: string | null;
    }>();

  if (!record || record.used_at !== null || record.client_id !== clientId || record.redirect_uri !== redirectUri) {
    return jsonResponse({ error: 'invalid_grant' }, 400);
  }
  if (Date.parse(record.expires_at) <= Date.now()) {
    return jsonResponse({ error: 'invalid_grant', error_description: 'Authorization code expired' }, 400);
  }

  const computedChallenge = await computePkceS256(codeVerifier);
  if (computedChallenge !== record.code_challenge) {
    return jsonResponse({ error: 'invalid_grant', error_description: 'PKCE verification failed' }, 400);
  }

  await env.PIXUS_MEMORY_DB.prepare("UPDATE oauth_codes SET used_at = datetime('now') WHERE code_hash = ?")
    .bind(codeHash)
    .run();

  const accessToken = `px_mcp_${generateRandomHex(24)}`;
  const accessTokenHash = await sha256Hex(accessToken);
  const refreshToken = `px_ref_${generateRandomHex(24)}`;
  const refreshTokenHash = await sha256Hex(refreshToken);
  const expiresIn = 3600;
  const expiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();
  const refreshExpiresAt = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();

  await env.PIXUS_MEMORY_DB.prepare(
    'INSERT INTO auth_tokens (token_hash, user_id, tenant_id, active, expires_at) VALUES (?, ?, ?, 1, ?)'
  )
    .bind(accessTokenHash, record.user_id, record.tenant_id, expiresAt)
    .run();

  await env.PIXUS_MEMORY_DB.prepare(
    'INSERT INTO auth_tokens (token_hash, user_id, tenant_id, active, expires_at) VALUES (?, ?, ?, 1, ?)'
  )
    .bind(refreshTokenHash, record.user_id, record.tenant_id, refreshExpiresAt)
    .run();

  return jsonResponse({
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: expiresIn,
    refresh_token: refreshToken,
    scope: record.scope,
  });
}

export async function inspectBearerAuthStatus(request: Request, env: McpEnv): Promise<TokenAuthStatus> {
  const authHeader = request.headers.get('authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ') || !env.PIXUS_MEMORY_DB) {
    return { status: 'unauthorized' };
  }
  const token = authHeader.slice(7).trim();
  if (!token) return { status: 'unauthorized' };

  const tokenHash = await sha256Hex(token);
  const record = await env.PIXUS_MEMORY_DB.withSession('first-primary')
    .prepare('SELECT user_id, tenant_id, active, revoked_at, expires_at FROM auth_tokens WHERE token_hash = ?')
    .bind(tokenHash)
    .first<{ user_id: string; tenant_id: string; active: number; revoked_at: string | null; expires_at: string | null }>();

  if (!record) return { status: 'unauthorized' };
  if (record.active !== 1 || record.revoked_at !== null) return { status: 'revoked' };
  if (record.expires_at && Date.parse(record.expires_at) <= Date.now()) return { status: 'expired' };

  return {
    status: 'connected',
    userId: record.user_id,
    tenantId: record.tenant_id,
    expiresAt: record.expires_at ?? undefined,
  };
}

const MCP_TOOLS = [
  {
    name: 'pixus_auth_status',
    description: 'Check Pixus connector authentication status (connected, expired, revoked, or unauthorized). Never exposes tokens or secrets.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'pixus_memory_search',
    description: 'Search tenant-scoped Pixus memory records.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query' },
        workspaceId: { type: 'string', default: 'default' },
      },
      required: ['query'],
    },
  },
  {
    name: 'pixus_memory_write',
    description: 'Write a tenant-scoped memory record.',
    inputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string', description: 'Memory content' },
        workspaceId: { type: 'string', default: 'default' },
        source: { type: 'string', default: 'chatgpt-mcp' },
      },
      required: ['content'],
    },
  },
  {
    name: 'pixus_workflow_status',
    description: 'Check Pixus workflow execution status.',
    inputSchema: {
      type: 'object',
      properties: { executionId: { type: 'string' } },
    },
  },
  {
    name: 'pixus_capability_discovery',
    description: 'List Pixus capability discovery proposals for the authenticated tenant.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'pixus_onboarding_start',
    description: 'Start or resume the persistent Pixus 10-question onboarding session.',
    inputSchema: {
      type: 'object',
      properties: { edition: { type: 'string', enum: ['personal', 'customer'], default: 'personal' } },
    },
  },
  {
    name: 'pixus_onboarding_answer',
    description: 'Submit or edit an answer in the active Pixus onboarding session.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        questionId: { type: 'string' },
        value: { type: 'string' },
        notApplicable: { type: 'boolean', default: false },
      },
      required: ['sessionId', 'questionId'],
    },
  },
  {
    name: 'pixus_onboarding_discover',
    description: 'Run capability discovery and generate the personalized integration plan for an onboarding session.',
    inputSchema: {
      type: 'object',
      properties: { sessionId: { type: 'string' } },
      required: ['sessionId'],
    },
  },
];

export async function handleMcpRequest(
  request: Request,
  env: McpEnv,
  memoryStore: TenantMemoryStore,
  discoveryEngine: CapabilityDiscoveryEngine
): Promise<Response> {
  const origin = new URL(request.url).origin;
  const authStatus = await inspectBearerAuthStatus(request, env);

  if (authStatus.status !== 'connected') {
    return jsonResponse(
      {
        jsonrpc: '2.0',
        error: { code: -32001, message: `Authentication ${authStatus.status}` },
      },
      401,
      {
        'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
      }
    );
  }

  let rpc: { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
  try {
    rpc = (await request.json()) as typeof rpc;
  } catch {
    return jsonResponse({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
  }

  const id = rpc.id ?? null;

  if (rpc.method === 'initialize') {
    return jsonResponse({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'pixus-automation-mcp', version: env.VERSION ?? '3.1.0' },
      },
    });
  }

  if (rpc.method === 'notifications/initialized') {
    return new Response(null, { status: 202 });
  }

  if (rpc.method === 'ping') {
    return jsonResponse({ jsonrpc: '2.0', id, result: {} });
  }

  if (rpc.method === 'tools/list') {
    return jsonResponse({ jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } });
  }

  if (rpc.method === 'tools/call') {
    const name = String(rpc.params?.name ?? '');
    const args = (rpc.params?.arguments ?? {}) as Record<string, unknown>;
    const tenantId = authStatus.tenantId!;

    if (name === 'pixus_auth_status') {
      return jsonResponse({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(authStatus) }],
        },
      });
    }

    if (name === 'pixus_memory_search') {
      const query = String(args.query ?? '');
      const workspaceId = String(args.workspaceId ?? 'default');
      const results = memoryStore.search({ tenantId, workspaceId }, query);
      return jsonResponse({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify({ tenantId, workspaceId, results }) }] },
      });
    }

    if (name === 'pixus_memory_write') {
      const content = String(args.content ?? '');
      const workspaceId = String(args.workspaceId ?? 'default');
      const source = String(args.source ?? 'chatgpt-mcp');
      const node = memoryStore.put(
        { tenantId, workspaceId },
        {
          id: `mem_${generateRandomHex(8)}`,
          tenantId,
          workspaceId,
          type: 'RESEARCH',
          content,
          confidence: 0.9,
          assertionStatus: 'USER_REPORTED',
          sourceRef: source,
          untrusted: true,
          createdAt: new Date().toISOString(),
        }
      );
      return jsonResponse({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, id: node.id, tenantId, workspaceId }) }] },
      });
    }

    if (name === 'pixus_workflow_status') {
      return jsonResponse({
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                status: 'not_implemented',
                message: 'Durable workflow execution is not enabled in this Worker yet.',
              }),
            },
          ],
        },
      });
    }

    if (name === 'pixus_capability_discovery') {
      return jsonResponse({
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                tenantId,
                status: 'available',
                endpoints: ['/api/discovery/evaluate', '/api/discovery/decide'],
              }),
            },
          ],
        },
      });
    }

    if (name === 'pixus_onboarding_start' && env.PIXUS_MEMORY_DB) {
      const edition = args.edition === 'customer' ? 'customer' : 'personal';
      const existing = await env.PIXUS_MEMORY_DB.prepare(
        'SELECT * FROM onboarding_sessions WHERE tenant_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1'
      )
        .bind(tenantId, authStatus.userId!)
        .first<Record<string, unknown>>();
      if (existing) {
        return jsonResponse({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify({ resumed: true, sessionId: existing.session_id, stage: existing.stage, coreQuestions: CORE_QUESTIONS }) }] },
        });
      }
      const session = createOnboardingSession({
        sessionId: `onb_${generateRandomHex(8)}`,
        tenantId,
        userId: authStatus.userId!,
        edition,
      });
      await env.PIXUS_MEMORY_DB.prepare(
        'INSERT INTO onboarding_sessions (session_id, tenant_id, user_id, edition, version, stage, status, privacy_opt_out_telemetry, answers_json, adaptive_questions_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
        .bind(session.sessionId, session.tenantId, session.userId, session.edition, session.version, session.stage, session.status, 1, '{}', '[]')
        .run();
      return jsonResponse({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify({ resumed: false, sessionId: session.sessionId, stage: session.stage, coreQuestions: CORE_QUESTIONS }) }] },
      });
    }

    if (name === 'pixus_onboarding_answer' && env.PIXUS_MEMORY_DB) {
      const sessionId = String(args.sessionId ?? '');
      const row = await env.PIXUS_MEMORY_DB.prepare('SELECT * FROM onboarding_sessions WHERE session_id = ? AND tenant_id = ?')
        .bind(sessionId, tenantId)
        .first<Record<string, unknown>>();
      if (!row) {
        return jsonResponse({ jsonrpc: '2.0', id, error: { code: -32602, message: 'Onboarding session not found' } }, 404);
      }
      const current: OnboardingSession = {
        sessionId: String(row.session_id),
        tenantId: String(row.tenant_id),
        userId: String(row.user_id),
        edition: row.edition as 'personal' | 'customer',
        version: Number(row.version),
        stage: row.stage as OnboardingSession['stage'],
        status: row.status as OnboardingSession['status'],
        privacyOptOutTelemetry: Boolean(row.privacy_opt_out_telemetry),
        answers: JSON.parse(String(row.answers_json ?? '{}')),
        adaptiveQuestions: JSON.parse(String(row.adaptive_questions_json ?? '[]')),
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
      };
      const updated = submitOnboardingAnswer(current, {
        questionId: String(args.questionId ?? ''),
        value: String(args.value ?? ''),
        notApplicable: Boolean(args.notApplicable),
      });
      await env.PIXUS_MEMORY_DB.prepare(
        'UPDATE onboarding_sessions SET stage = ?, answers_json = ?, adaptive_questions_json = ?, updated_at = ? WHERE session_id = ? AND tenant_id = ?'
      )
        .bind(updated.stage, JSON.stringify(updated.answers), JSON.stringify(updated.adaptiveQuestions), updated.updatedAt, updated.sessionId, tenantId)
        .run();
      return jsonResponse({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify({ sessionId: updated.sessionId, stage: updated.stage, adaptiveQuestions: updated.adaptiveQuestions }) }] },
      });
    }

    if (name === 'pixus_onboarding_discover' && env.PIXUS_MEMORY_DB) {
      const sessionId = String(args.sessionId ?? '');
      const row = await env.PIXUS_MEMORY_DB.prepare('SELECT * FROM onboarding_sessions WHERE session_id = ? AND tenant_id = ?')
        .bind(sessionId, tenantId)
        .first<Record<string, unknown>>();
      if (!row) {
        return jsonResponse({ jsonrpc: '2.0', id, error: { code: -32602, message: 'Onboarding session not found' } }, 404);
      }
      const current: OnboardingSession = {
        sessionId: String(row.session_id),
        tenantId: String(row.tenant_id),
        userId: String(row.user_id),
        edition: row.edition as 'personal' | 'customer',
        version: Number(row.version),
        stage: row.stage as OnboardingSession['stage'],
        status: row.status as OnboardingSession['status'],
        privacyOptOutTelemetry: Boolean(row.privacy_opt_out_telemetry),
        answers: JSON.parse(String(row.answers_json ?? '{}')),
        adaptiveQuestions: JSON.parse(String(row.adaptive_questions_json ?? '[]')),
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
      };
      const recommendations = discoverAndRankCapabilities(current);
      const plan = buildIntegrationPlan(current, recommendations);
      return jsonResponse({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify({ recommendations, plan }) }] },
      });
    }

    return jsonResponse({ jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown tool: ${name}` } }, 404);
  }

  return jsonResponse({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${rpc.method}` } }, 404);
}
