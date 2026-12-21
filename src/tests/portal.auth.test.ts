import { describe, expect, it } from 'vitest';
import { verifyGoogleIdToken } from '../auth/oidc.js';
import worker, { type Env } from '../worker.js';

function makeJwt(claims: Record<string, unknown>): string {
  const b64 = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64(claims)}.fake-sig`;
}

const mockEnv: Env = {
  ENVIRONMENT: 'staging',
  GOOGLE_CLIENT_ID: 'mock-client-id',
  GOOGLE_CLIENT_SECRET: 'mock-client-secret',
  PIXUS_MEMORY_DB: {
    prepare: () => {
      const p = {
        bind: () => p,
        first: async <T = unknown>() => null as T | null,
      };
      return p;
    },
  },
  PIXUS_CONFIG_KV: {
    get: async () => null,
  },
};

describe('Pixus Google OIDC, Session & Creator Portal', () => {
  it('verifies valid Google ID token and rejects invalid signature, wrong audience, expired, or wrong nonce', async () => {
    const valid = makeJwt({
      iss: 'https://accounts.google.com',
      aud: 'mock-client-id',
      sub: 'google-sub-123',
      nonce: 'n-1',
      exp: 9999999999,
    });
    const claims = await verifyGoogleIdToken(valid, {
      expectedAudience: 'mock-client-id',
      expectedNonce: 'n-1',
      verifySignature: async () => true,
      nowEpochSec: 1000,
    });
    expect(claims.sub).toBe('google-sub-123');

    await expect(
      verifyGoogleIdToken(valid, {
        expectedAudience: 'mock-client-id',
        expectedNonce: 'n-1',
        verifySignature: async () => false,
        nowEpochSec: 1000,
      }),
    ).rejects.toThrow('Invalid ID token signature');

    await expect(
      verifyGoogleIdToken(valid, {
        expectedAudience: 'wrong-aud',
        expectedNonce: 'n-1',
        verifySignature: async () => true,
        nowEpochSec: 1000,
      }),
    ).rejects.toThrow('Invalid ID token audience');

    await expect(
      verifyGoogleIdToken(valid, {
        expectedAudience: 'mock-client-id',
        expectedNonce: 'n-1',
        verifySignature: async () => true,
        nowEpochSec: 99999999999,
      }),
    ).rejects.toThrow('ID token expired');

    await expect(
      verifyGoogleIdToken(valid, {
        expectedAudience: 'mock-client-id',
        expectedNonce: 'wrong-nonce',
        verifySignature: async () => true,
        nowEpochSec: 1000,
      }),
    ).rejects.toThrow('Invalid ID token nonce');
  });

  it('renders /login with Continue with Google', async () => {
    const res = await worker.fetch(new Request('https://example.com/login'), mockEnv);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Continue with Google');
  });

  it('rejects replayed or missing OIDC state on /auth/google/callback', async () => {
    const res = await worker.fetch(
      new Request('https://example.com/auth/google/callback?state=replayed&code=abc'),
      mockEnv,
    );
    expect(res.status).toBe(403);
  });

  it('rejects unauthenticated /welcome and /admin with 401', async () => {
    expect((await worker.fetch(new Request('https://example.com/welcome'), mockEnv)).status).toBe(401);
    expect((await worker.fetch(new Request('https://example.com/admin'), mockEnv)).status).toBe(401);
  });
});
