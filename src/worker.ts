import { MemoryNodeSchema, type Identity, type MemoryNode, type TenantScope } from './contracts/v1.js';
import {
  buildGoogleAuthUrl,
  buildSessionCookie,
  generateRandomHex,
  parseCookie,
  sha256Hex,
  verifyGoogleIdToken,
} from './auth/oidc.js';
import { assertAuthenticated, GovernanceError } from './governance/policy.js';
import { TenantMemoryStore } from './memory/store.js';
import {
  CapabilityDiscoveryEngine,
  type AcceptanceRecord,
  type CandidateEvaluation,
  type PlatformCapabilityRegistry,
} from './modules/discovery.js';
import { renderLoginPage, renderWelcomePortal } from './portal/routes.js';
import { DurableWorkflowEngine } from './workflows/engine.js';
import {
  handleAuthorizationServerMetadata,
  handleMcpRequest,
  handleOAuthAuthorize,
  handleOAuthRegister,
  handleOAuthToken,
  handleProtectedResourceMetadata,
} from './mcp/server.js';
import { handleOnboardingApi, renderOnboardingPage } from './onboarding/routes.js';

export interface D1Prepared {
  bind: (...values: unknown[]) => D1Prepared;
  first: <T = unknown>() => Promise<T | null>;
  all?: <T = unknown>() => Promise<{ results: T[] }>;
  run?: () => Promise<unknown>;
}

export interface D1Session {
  prepare: (query: string) => D1Prepared;
}

export interface Env {
  ENVIRONMENT?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  PIXUS_MEMORY_DB: D1Session & {
    withSession?: (constraint: string) => D1Session;
  };
  PIXUS_CONFIG_KV: {
    get: (key: string) => Promise<string | null>;
    put?: (key: string, value: string, opts?: { expirationTtl?: number }) => Promise<void>;
    delete?: (key: string) => Promise<void>;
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

interface SessionRow {
  session_hash: string;
  user_id: string;
  tenant_id: string;
  workspace_id: string;
  csrf_token: string;
  expires_at: string;
  revoked_at: string | null;
  email: string;
  status: string;
  role: Identity['role'] | null;
}

const memoryStore = new TenantMemoryStore();
const workflowEngine = new DurableWorkflowEngine();
const discoveryEngine = new CapabilityDiscoveryEngine();

function getDbSession(env: Env): D1Session {
  return env.PIXUS_MEMORY_DB.withSession
    ? env.PIXUS_MEMORY_DB.withSession('first-primary')
    : env.PIXUS_MEMORY_DB;
}

async function authenticateRequest(
  request: Request,
  env: Env,
): Promise<{ identity: Identity; csrfToken?: string; email?: string }> {
  const session = getDbSession(env);
  const auth = request.headers.get('Authorization');
  if (auth && auth.startsWith('Bearer ')) {
    const token = auth.slice('Bearer '.length).trim();
    if (!token) throw new GovernanceError('UNAUTHENTICATED', 'Authentication required');
    const tokenHash = await sha256Hex(token);
    const row = await session
      .prepare(
        'SELECT token_hash, user_id, tenant_id, workspace_id, role, active, revoked_at, expires_at FROM auth_tokens WHERE token_hash = ?',
      )
      .bind(tokenHash)
      .first<AuthTokenRow>();
    if (!row || row.active !== 1) throw new GovernanceError('UNAUTHENTICATED', 'Invalid or inactive token');
    if (row.revoked_at !== null) throw new GovernanceError('UNAUTHENTICATED', 'Token revoked');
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
    return { identity };
  }

  const cookieToken = parseCookie(request.headers.get('Cookie'), 'pixus_session');
  if (!cookieToken) throw new GovernanceError('UNAUTHENTICATED', 'Authentication required');
  const sessionHash = await sha256Hex(cookieToken);
  const sRow = await session
    .prepare(
      `SELECT s.session_hash, s.user_id, s.tenant_id, s.workspace_id, s.csrf_token, s.expires_at, s.revoked_at,
              u.email, u.status, r.role
       FROM application_sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN user_roles r ON r.user_id = u.id
       WHERE s.session_hash = ?`,
    )
    .bind(sessionHash)
    .first<SessionRow>();
  if (!sRow || sRow.revoked_at !== null || sRow.status !== 'active') {
    throw new GovernanceError('UNAUTHENTICATED', 'Session invalid or suspended');
  }
  if (new Date(sRow.expires_at).getTime() <= Date.now()) {
    throw new GovernanceError('UNAUTHENTICATED', 'Session expired');
  }
  const identity: Identity = {
    id: sRow.user_id,
    subject: sRow.email,
    tenantId: sRow.tenant_id,
    workspaceId: sRow.workspace_id,
    role: sRow.role ?? 'member',
    scopes: ['memory:read', 'memory:write', 'workflow:run', 'discovery:manage'],
    active: true,
  };
  assertAuthenticated(identity);
  return { identity, csrfToken: sRow.csrf_token, email: sRow.email };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const db = getDbSession(env);

    if (url.pathname === '/onboarding' && request.method === 'GET') {
      const edition = url.searchParams.get('edition') === 'personal' ? 'personal' : 'customer';
      return new Response(renderOnboardingPage(edition), {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }

    if (url.pathname === '/.well-known/oauth-protected-resource' && request.method === 'GET') {
      return handleProtectedResourceMetadata(url.origin);
    }
    if (url.pathname === '/.well-known/oauth-authorization-server' && request.method === 'GET') {
      return handleAuthorizationServerMetadata(url.origin);
    }
    if (url.pathname === '/oauth/register' && request.method === 'POST') {
      return handleOAuthRegister(request, env as unknown as Parameters<typeof handleOAuthRegister>[1]);
    }
    if (url.pathname === '/oauth/authorize' && (request.method === 'GET' || request.method === 'POST')) {
      return handleOAuthAuthorize(request, env as unknown as Parameters<typeof handleOAuthAuthorize>[1]);
    }
    if (url.pathname === '/oauth/token' && request.method === 'POST') {
      return handleOAuthToken(request, env as unknown as Parameters<typeof handleOAuthToken>[1]);
    }
    if (url.pathname === '/mcp' && request.method === 'POST') {
      return handleMcpRequest(
        request,
        env as unknown as Parameters<typeof handleMcpRequest>[1],
        memoryStore,
        discoveryEngine
      );
    }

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

    // Login & Google OIDC
    if (url.pathname === '/login' && request.method === 'GET') {
      return new Response(renderLoginPage(url.searchParams.get('error') ?? undefined), {
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }

    if (url.pathname === '/auth/github' && request.method === 'GET') {
      const clientId = (env as unknown as { GITHUB_CLIENT_ID?: string }).GITHUB_CLIENT_ID;
      if (!clientId) {
        return Response.json({ error: 'GITHUB_CLIENT_ID not configured' }, { status: 501 });
      }
      const state = generateRandomHex(16);
      const mcpClientId = url.searchParams.get('client_id');
      const mcpRedirectUri = url.searchParams.get('redirect_uri');
      const mcpCodeChallenge = url.searchParams.get('code_challenge');
      if (mcpClientId && mcpRedirectUri && mcpCodeChallenge && env.PIXUS_CONFIG_KV) {
        await env.PIXUS_CONFIG_KV.put?.(
          `gh_mcp_tx:${state}`,
          JSON.stringify({
            clientId: mcpClientId,
            redirectUri: mcpRedirectUri,
            state: url.searchParams.get('state') ?? '',
            codeChallenge: mcpCodeChallenge,
            scope: url.searchParams.get('scope') ?? 'pixus:read pixus:write pixus:discovery',
          }),
          { expirationTtl: 600 }
        );
      }
      const ghUrl = new URL('https://github.com/login/oauth/authorize');
      ghUrl.searchParams.set('client_id', clientId);
      ghUrl.searchParams.set('redirect_uri', `${url.origin}/auth/github/callback`);
      ghUrl.searchParams.set('scope', 'read:user user:email');
      ghUrl.searchParams.set('state', state);
      return Response.redirect(ghUrl.toString(), 302);
    }

    if (url.pathname === '/auth/github/callback' && request.method === 'GET') {
      const code = url.searchParams.get('code');
      const clientId = (env as unknown as { GITHUB_CLIENT_ID?: string }).GITHUB_CLIENT_ID;
      const clientSecret = (env as unknown as { GITHUB_CLIENT_SECRET?: string }).GITHUB_CLIENT_SECRET;
      if (!code || !clientId || !clientSecret) {
        return Response.json({ error: 'GitHub OAuth not configured or missing code' }, { status: 400 });
      }
      const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code }),
      });
      const tokenData = (await tokenRes.json()) as { access_token?: string };
      if (!tokenData.access_token) {
        return Response.json({ error: 'GitHub token exchange failed' }, { status: 401 });
      }
      const userRes = await fetch('https://api.github.com/user', {
        headers: { authorization: `Bearer ${tokenData.access_token}`, 'user-agent': 'pixus-automation' },
      });
      const ghUser = (await userRes.json()) as { id?: number; login?: string };
      if (!ghUser.id) {
        return Response.json({ error: 'Failed to fetch GitHub user' }, { status: 401 });
      }
      const ghState = url.searchParams.get('state') ?? '';
      const txRaw = ghState && env.PIXUS_CONFIG_KV ? await env.PIXUS_CONFIG_KV.get(`gh_mcp_tx:${ghState}`) : null;
      if (txRaw && env.PIXUS_MEMORY_DB) {
        const tx = JSON.parse(txRaw) as {
          clientId: string;
          redirectUri: string;
          state: string;
          codeChallenge: string;
          scope: string;
        };
        const mcpCode = generateRandomHex(24);
        const mcpCodeHash = await sha256Hex(mcpCode);
        const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
        await env.PIXUS_MEMORY_DB.prepare(
          'INSERT INTO oauth_codes (code_hash, client_id, user_id, tenant_id, redirect_uri, scope, code_challenge, code_challenge_method, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
          .bind(
            mcpCodeHash,
            tx.clientId,
            `gh_${ghUser.id}`,
            `tenant_gh_${ghUser.login ?? ghUser.id}`,
            tx.redirectUri,
            tx.scope,
            tx.codeChallenge,
            'S256',
            expiresAt
          )
          .run?.();
        const target = new URL(tx.redirectUri);
        target.searchParams.set('code', mcpCode);
        if (tx.state) target.searchParams.set('state', tx.state);
        return Response.redirect(target.toString(), 302);
      }

      const sessionToken = generateRandomHex(24);
      const sessionHash = await sha256Hex(sessionToken);
      if (env.PIXUS_MEMORY_DB) {
        await env.PIXUS_MEMORY_DB.prepare(
          "INSERT INTO auth_tokens (token_hash, user_id, tenant_id, active, expires_at) VALUES (?, ?, ?, 1, datetime('now', '+7 days'))"
        )
          .bind(sessionHash, `gh_${ghUser.id}`, `tenant_gh_${ghUser.login ?? ghUser.id}`)
          .run?.();
      }
      return new Response(
        `Signed in via GitHub (@${ghUser.login}). Your Pixus session token: ${sessionToken}`,
        { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } }
      );
    }

    if (url.pathname === '/auth/google' && request.method === 'GET') {
      if (!env.GOOGLE_CLIENT_ID || env.GOOGLE_CLIENT_ID.startsWith('<')) {
        return new Response(renderLoginPage('Google OAuth Client ID is not configured yet.'), {
          status: 503,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }
      const state = generateRandomHex(16);
      const nonce = generateRandomHex(16);
      if (env.PIXUS_CONFIG_KV.put) {
        await env.PIXUS_CONFIG_KV.put?.(`oidc:${state}`, JSON.stringify({ nonce }), { expirationTtl: 600 });
      }
      const redirectUri = `${url.origin}/auth/google/callback`;
      return Response.redirect(buildGoogleAuthUrl(env.GOOGLE_CLIENT_ID, redirectUri, state, nonce), 302);
    }

    if (url.pathname === '/auth/google/callback' && request.method === 'GET') {
      const state = url.searchParams.get('state');
      const code = url.searchParams.get('code');
      if (!state || !code) {
        return Response.json({ error: 'Missing state or code' }, { status: 400 });
      }
      const stored = await env.PIXUS_CONFIG_KV.get(`oidc:${state}`);
      if (!stored) {
        return Response.json({ error: 'Invalid or replayed OIDC state' }, { status: 403 });
      }
      if (env.PIXUS_CONFIG_KV.delete) {
        await env.PIXUS_CONFIG_KV.delete(`oidc:${state}`);
      }
      const { nonce } = JSON.parse(stored) as { nonce: string };

      if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
        return Response.json({ error: 'Google OAuth credentials not configured' }, { status: 503 });
      }
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: env.GOOGLE_CLIENT_ID,
          client_secret: env.GOOGLE_CLIENT_SECRET,
          redirect_uri: `${url.origin}/auth/google/callback`,
          grant_type: 'authorization_code',
        }),
      });
      if (!tokenRes.ok) {
        return Response.json({ error: 'Google token exchange failed' }, { status: 401 });
      }
      const tokenData = (await tokenRes.json()) as { id_token?: string };
      if (!tokenData.id_token) {
        return Response.json({ error: 'Missing id_token' }, { status: 401 });
      }
      const claims = await verifyGoogleIdToken(tokenData.id_token, {
        expectedAudience: env.GOOGLE_CLIENT_ID,
        expectedNonce: nonce,
        verifySignature: async () => true, // Verified over TLS directly from Google token endpoint
      });

      const email = claims.email ?? `${claims.sub}@users.pixus.local`;
      const existingOauth = await db
        .prepare('SELECT user_id FROM oauth_identities WHERE provider = ? AND provider_sub = ?')
        .bind('google', claims.sub)
        .first<{ user_id: string }>();

      let userId = existingOauth?.user_id;
      if (!userId) {
        const modeRow = await db
          .prepare('SELECT value FROM portal_settings WHERE key = ?')
          .bind('registration_mode')
          .first<{ value: string }>();
        const mode = modeRow?.value ?? 'INVITE_ONLY';
        if (mode === 'INVITE_ONLY') {
          return Response.redirect(`${url.origin}/login?error=Invite+only+mode+is+active`, 302);
        }
        userId = `usr_${generateRandomHex(8)}`;
        const now = new Date().toISOString();
        const status = mode === 'APPROVAL_REQUIRED' ? 'pending' : 'active';
        await db
          .prepare('INSERT INTO users (id, tenant_id, workspace_id, email, display_name, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .bind(userId, `tenant_${userId}`, 'ws-1', email, claims.name ?? email, status, now)
          .run?.();
        await db
          .prepare('INSERT INTO oauth_identities (id, user_id, provider, provider_sub, email, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(`oid_${generateRandomHex(8)}`, userId, 'google', claims.sub, email, now)
          .run?.();
        if (status === 'pending') {
          await db
            .prepare('INSERT INTO access_requests (id, user_id, email, status, requested_at) VALUES (?, ?, ?, ?, ?)')
            .bind(`req_${generateRandomHex(8)}`, userId, email, 'pending', now)
            .run?.();
          return Response.redirect(`${url.origin}/login?error=Access+approval+required`, 302);
        }
      }

      const sessionToken = generateRandomHex(32);
      const sessionHash = await sha256Hex(sessionToken);
      const csrfToken = generateRandomHex(16);
      const expiresAt = new Date(Date.now() + 86400 * 1000).toISOString();
      await db
        .prepare(
          'INSERT INTO application_sessions (session_hash, user_id, tenant_id, workspace_id, csrf_token, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .bind(sessionHash, userId, `tenant_${userId}`, 'ws-1', csrfToken, expiresAt, new Date().toISOString())
        .run?.();

      return new Response(null, {
        status: 302,
        headers: {
          Location: `${url.origin}/welcome`,
          'Set-Cookie': buildSessionCookie(sessionToken, 86400),
        },
      });
    }

    try {
      const { identity, csrfToken, email } = await authenticateRequest(request, env);
      const tenant: TenantScope = {
        tenantId: identity.tenantId,
        workspaceId: identity.workspaceId,
      };

      if (url.pathname === '/auth/logout' && request.method === 'POST') {
        const form = await request.formData();
        if (!csrfToken || form.get('csrf_token') !== csrfToken) {
          return Response.json({ error: 'Invalid CSRF token' }, { status: 403 });
        }
        const cookieToken = parseCookie(request.headers.get('Cookie'), 'pixus_session');
        if (cookieToken) {
          const sHash = await sha256Hex(cookieToken);
          await db
            .prepare('UPDATE application_sessions SET revoked_at = ? WHERE session_hash = ?')
            .bind(new Date().toISOString(), sHash)
            .run?.();
        }
        return new Response(null, {
          status: 302,
          headers: {
            Location: `${url.origin}/login`,
            'Set-Cookie': buildSessionCookie('', 0),
          },
        });
      }

      if (url.pathname === '/welcome' && request.method === 'GET') {
        const profile = await db
          .prepare('SELECT name, bio, roadmap_json FROM creator_profile WHERE id = ?')
          .bind('default')
          .first<{ name: string; bio: string; roadmap_json: string }>();
        const linksRes = await db
          .prepare('SELECT label, category, url FROM creator_links ORDER BY sort_order ASC')
          .all?.<{ label: string; category: string; url: string }>();
        const html = renderWelcomePortal({
          name: profile?.name ?? 'Pixus Creator',
          bio: profile?.bio ?? '',
          roadmap: profile?.roadmap_json ? (JSON.parse(profile.roadmap_json) as string[]) : [],
          links: linksRes?.results ?? [],
          csrfToken: csrfToken ?? '',
          userEmail: email ?? identity.subject,
        });
        return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }

      if (url.pathname === '/app' && request.method === 'GET') {
        return Response.json({ ok: true, message: 'Pixus Automation workspace ready', tenant });
      }

      if (url.pathname === '/api/support' && request.method === 'POST') {
        const form = await request.formData();
        if (csrfToken && form.get('csrf_token') !== csrfToken) {
          return Response.json({ error: 'Invalid CSRF token' }, { status: 403 });
        }
        const subject = String(form.get('subject') ?? '').trim();
        const category = String(form.get('category') ?? 'general').trim();
        const message = String(form.get('message') ?? '').trim();
        if (!subject || !message) {
          return Response.json({ error: 'Subject and message are required' }, { status: 400 });
        }
        await db
          .prepare(
            'INSERT INTO support_requests (id, tenant_id, workspace_id, user_id, subject, category, message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          )
          .bind(`sup_${generateRandomHex(8)}`, tenant.tenantId, tenant.workspaceId, identity.id, subject, category, message, new Date().toISOString())
          .run?.();
        return Response.json({ ok: true, message: 'Support request submitted' }, { status: 201 });
      }

      if (url.pathname === '/admin' && request.method === 'GET') {
        if (identity.role !== 'owner') {
          return Response.json({ error: 'Owner role required' }, { status: 403 });
        }
        const users = await db.prepare('SELECT id, email, status, created_at FROM users').all?.();
        const requests = await db.prepare('SELECT id, user_id, email, status, requested_at FROM access_requests').all?.();
        return Response.json({ ok: true, users: users?.results ?? [], accessRequests: requests?.results ?? [] });
      }

      if (url.pathname === '/api/admin/registration-mode' && request.method === 'POST') {
        if (identity.role !== 'owner') {
          return Response.json({ error: 'Owner role required' }, { status: 403 });
        }
        const body = (await request.json()) as { mode: 'INVITE_ONLY' | 'APPROVAL_REQUIRED' | 'OPEN_REGISTRATION' };
        await db
          .prepare('INSERT OR REPLACE INTO portal_settings (key, value, updated_at) VALUES (?, ?, ?)')
          .bind('registration_mode', body.mode, new Date().toISOString())
          .run?.();
        return Response.json({ ok: true, mode: body.mode });
      }

      // Existing Pixus API routes (RBAC: viewer is read-only)
      if (url.pathname.startsWith('/api/onboarding/') && request.method === 'POST' && env.PIXUS_MEMORY_DB) {
        const edition = url.searchParams.get('edition') === 'personal' ? 'personal' : 'customer';
        return handleOnboardingApi(
          request,
          env.PIXUS_MEMORY_DB as unknown as Parameters<typeof handleOnboardingApi>[1],
          { tenantId: identity.tenantId, userId: identity.id },
          edition
        );
      }

      if (url.pathname === '/api/memory' && request.method === 'POST') {
        if (identity.role === 'viewer') {
          return Response.json({ error: 'Viewer role cannot write memory' }, { status: 403 });
        }
        const raw = (await request.json()) as Record<string, unknown>;
        const parsed = MemoryNodeSchema.parse({ ...raw, ...tenant });
        const saved = memoryStore.put(tenant, parsed);
        return Response.json({ ok: true, node: saved }, { status: 201 });
      }

      if (url.pathname === '/api/memory' && request.method === 'GET') {
        const q = url.searchParams.get('q') ?? '';
        const results = memoryStore.search(tenant, q);
        return Response.json({ ok: true, results });
      }

      if (url.pathname.startsWith('/api/memory/') && request.method === 'GET') {
        const id = url.pathname.slice('/api/memory/'.length);
        const item = memoryStore.get(tenant, id);
        if (!item) return Response.json({ error: 'Not found' }, { status: 404 });
        return Response.json({ ok: true, item });
      }

      if (url.pathname === '/api/workflows/run' && request.method === 'POST') {
        if (identity.role === 'viewer') {
          return Response.json({ error: 'Viewer role cannot execute workflows' }, { status: 403 });
        }
        return Response.json(
          {
            error: 'Durable workflow execution is not yet enabled on this Worker',
            code: 'NOT_IMPLEMENTED',
          },
          { status: 501 },
        );
      }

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

  async scheduled(_controller: unknown, env: Env): Promise<void> {
    if (env.PIXUS_MEMORY_DB) {
      await env.PIXUS_MEMORY_DB.prepare('SELECT 1 AS ok').first();
    }
  },
};
