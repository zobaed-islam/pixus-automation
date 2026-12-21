export interface GoogleIdTokenClaims {
  iss: string;
  aud: string;
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  nonce?: string;
  exp: number;
}

export function generateRandomHex(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function buildGoogleAuthUrl(
  clientId: string,
  redirectUri: string,
  state: string,
  nonce: string,
): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    access_type: 'online',
    prompt: 'select_account',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const json = atob(padded);
  return JSON.parse(json) as T;
}

export async function verifyGoogleIdToken(
  idToken: string,
  opts: {
    expectedAudience: string;
    expectedNonce: string;
    verifySignature: (token: string) => Promise<boolean>;
    nowEpochSec?: number;
  },
): Promise<GoogleIdTokenClaims> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed ID token');
  }
  const sigValid = await opts.verifySignature(idToken);
  if (!sigValid) {
    throw new Error('Invalid ID token signature');
  }
  const claims = decodeBase64UrlJson<GoogleIdTokenClaims>(parts[1]);
  if (claims.iss !== 'https://accounts.google.com' && claims.iss !== 'accounts.google.com') {
    throw new Error('Invalid ID token issuer');
  }
  if (claims.aud !== opts.expectedAudience) {
    throw new Error('Invalid ID token audience');
  }
  const now = opts.nowEpochSec ?? Math.floor(Date.now() / 1000);
  if (!claims.exp || claims.exp <= now) {
    throw new Error('ID token expired');
  }
  if (!claims.nonce || claims.nonce !== opts.expectedNonce) {
    throw new Error('Invalid ID token nonce');
  }
  if (!claims.sub) {
    throw new Error('Missing sub claim');
  }
  return claims;
}

export function parseCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return rest.join('=');
  }
  return null;
}

export function buildSessionCookie(sessionToken: string, maxAgeSec = 86400): string {
  return `pixus_session=${sessionToken}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}`;
}
