import { describe, expect, it } from 'vitest';
import worker from '../worker.js';
import { sha256Hex } from '../auth/oidc.js';

function createMockD1() {
  const authTokens = new Map<string, { user_id: string; tenant_id: string; active: number; revoked_at: string | null; expires_at: string | null }>();
  const oauthClients = new Map<string, { client_id: string; client_name: string; redirect_uris: string }>();
  const oauthCodes = new Map<string, Record<string, unknown>>();

  const makeStmt = (sql: string) => {
    let args: unknown[] = [];
    const stmt = {
      bind: (...v: unknown[]) => {
        args = v;
        return stmt;
      },
      first: async <T = unknown>(): Promise<T | null> => {
        if (sql.includes('FROM auth_tokens WHERE token_hash = ?')) {
          return (authTokens.get(String(args[0])) as T) ?? null;
        }
        if (sql.includes('FROM oauth_clients WHERE client_id = ?')) {
          return (oauthClients.get(String(args[0])) as T) ?? null;
        }
        if (sql.includes('FROM oauth_codes WHERE code_hash = ?')) {
          return (oauthCodes.get(String(args[0])) as T) ?? null;
        }
        return null;
      },
      run: async () => {
        if (sql.includes('INSERT INTO oauth_clients')) {
          oauthClients.set(String(args[0]), {
            client_id: String(args[0]),
            client_name: String(args[2]),
            redirect_uris: String(args[3]),
          });
        } else if (sql.includes('INSERT INTO oauth_codes')) {
          oauthCodes.set(String(args[0]), {
            code_hash: String(args[0]),
            client_id: String(args[1]),
            user_id: String(args[2]),
            tenant_id: String(args[3]),
            redirect_uri: String(args[4]),
            scope: String(args[5]),
            code_challenge: String(args[6]),
            expires_at: String(args[8]),
            used_at: null,
          });
        } else if (sql.includes('UPDATE oauth_codes SET used_at')) {
          const rec = oauthCodes.get(String(args[0]));
          if (rec) rec.used_at = new Date().toISOString();
        } else if (sql.includes('INSERT INTO auth_tokens')) {
          authTokens.set(String(args[0]), {
            user_id: String(args[1]),
            tenant_id: String(args[2]),
            active: 1,
            revoked_at: null,
            expires_at: String(args[3]),
          });
        }
        return { success: true };
      },
    };
    return stmt;
  };

  return {
    authTokens,
    db: {
      prepare: makeStmt,
      withSession: () => ({ prepare: makeStmt }),
    },
  };
}

describe('ChatGPT MCP Connector & OAuth 2.1', () => {
  it('publishes valid OAuth protected resource and authorization server metadata', async () => {
    const { db } = createMockD1();
    const env = { PIXUS_MEMORY_DB: db, ENVIRONMENT: 'test', VERSION: '3.1.0' };

    const prm = await worker.fetch(new Request('https://pixus.example/.well-known/oauth-protected-resource'), env as never);
    expect(prm.status).toBe(200);
    const prmJson = (await prm.json()) as { resource: string; authorization_servers: string[] };
    expect(prmJson.resource).toBe('https://pixus.example/mcp');
    expect(prmJson.authorization_servers).toEqual(['https://pixus.example']);

    const asm = await worker.fetch(new Request('https://pixus.example/.well-known/oauth-authorization-server'), env as never);
    expect(asm.status).toBe(200);
    const asmJson = (await asm.json()) as { authorization_endpoint: string; token_endpoint: string; registration_endpoint: string };
    expect(asmJson.authorization_endpoint).toBe('https://pixus.example/oauth/authorize');
    expect(asmJson.token_endpoint).toBe('https://pixus.example/oauth/token');
    expect(asmJson.registration_endpoint).toBe('https://pixus.example/oauth/register');
  });

  it('completes OAuth PKCE flow, exposes MCP tools, and enforces auth status without leaking secrets', async () => {
    const { db, authTokens } = createMockD1();
    const seedToken = 'px_seed_synthetic_token_123';
    authTokens.set(await sha256Hex(seedToken), {
      user_id: 'user_1',
      tenant_id: 'tenant_alpha',
      active: 1,
      revoked_at: null,
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    });
    const env = { PIXUS_MEMORY_DB: db, ENVIRONMENT: 'test', VERSION: '3.1.0' };

    // 1. Unauthenticated /mcp returns 401 with resource_metadata
    const unauth = await worker.fetch(
      new Request('https://pixus.example/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
      }),
      env as never
    );
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get('www-authenticate')).toContain('oauth-protected-resource');

    // 2. Dynamic client registration
    const reg = await worker.fetch(
      new Request('https://pixus.example/oauth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          client_name: 'ChatGPT',
          redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
        }),
      }),
      env as never
    );
    expect(reg.status).toBe(201);
    const { client_id } = (await reg.json()) as { client_id: string };

    // 3. PKCE authorize
    const verifier = 'synthetic_pkce_verifier_value_for_testing_123456';
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');

    const form = new FormData();
    form.set('client_id', client_id);
    form.set('redirect_uri', 'https://chatgpt.com/connector_platform_oauth_redirect');
    form.set('state', 'xyz');
    form.set('code_challenge', challenge);
    form.set('scope', 'pixus:read pixus:write');
    form.set('pixus_token', seedToken);

    const authRes = await worker.fetch(
      new Request('https://pixus.example/oauth/authorize', { method: 'POST', body: form }),
      env as never
    );
    expect(authRes.status).toBe(302);
    const loc = new URL(authRes.headers.get('location')!);
    const code = loc.searchParams.get('code')!;
    expect(loc.searchParams.get('state')).toBe('xyz');

    // 4. Token exchange
    const tokenRes = await worker.fetch(
      new Request('https://pixus.example/oauth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          grant_type: 'authorization_code',
          code,
          redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
          client_id,
          code_verifier: verifier,
        }),
      }),
      env as never
    );
    expect(tokenRes.status).toBe(200);
    const { access_token } = (await tokenRes.json()) as { access_token: string };
    expect(access_token).toMatch(/^px_mcp_/);

    // 5. MCP tools/list
    const listRes = await worker.fetch(
      new Request('https://pixus.example/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${access_token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      }),
      env as never
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
    expect(listJson.result.tools.map((t) => t.name)).toEqual([
      'pixus_auth_status',
      'pixus_memory_search',
      'pixus_memory_write',
      'pixus_workflow_status',
      'pixus_capability_discovery',
      'pixus_onboarding_start',
      'pixus_onboarding_answer',
      'pixus_onboarding_discover',
    ]);

    // 6. pixus_auth_status
    const statusRes = await worker.fetch(
      new Request('https://pixus.example/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${access_token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'pixus_auth_status', arguments: {} } }),
      }),
      env as never
    );
    const statusText = ((await statusRes.json()) as { result: { content: Array<{ text: string }> } }).result.content[0].text;
    expect(statusText).toContain('"status":"connected"');
    expect(statusText).toContain('"tenantId":"tenant_alpha"');
    expect(statusText).not.toContain(access_token);
  });
});
