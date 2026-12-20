# Pixus Automation v3.1.0

**Governed Multi-Tenant AI Orchestration, Onboarding & Remote MCP Platform**

Pixus Automation is a Cloudflare Workers + D1 + KV platform that unifies your AI ecosystem with tenant-scoped memory, capability discovery, User Acceptance Gate (UAG) approvals, intelligent onboarding, and a Remote MCP + OAuth 2.1 server.

## Key Capabilities
- **Remote MCP Server (`/mcp`)**: OAuth 2.1 + PKCE (`S256`) + Dynamic Client Registration (`/oauth/register`) + Refresh Token rotation.
- **Intelligent Onboarding (`/onboarding`, `/api/onboarding/*`)**: 10-question core interview, 5–20 adaptive gap questions, duplicate-aware system discovery, and D1 persistence (`0005_onboarding.sql`).
- **Capability Discovery & UAG (`src/modules/discovery.ts`)**: 13 host capability flags, 100-point scoring, version/checksum-bound acceptance, and rollback.
- **Tenant-Scoped Memory & Governance (`src/memory/store.ts`, `src/governance/policy.ts`)**: Strict tenant isolation, `UNTRUSTED_DATA` tagging, and budget enforcement.
- **Auth & Portal (`/login`, `/auth/google`, `/auth/github`, `/welcome`, `/admin`)**: Separate website login (Google OIDC / GitHub OAuth) and SHA-256 hashed D1 `auth_tokens` (`withSession('first-primary')`).

## Quick Start
```bash
npm ci
npm run typecheck
npx vitest run
npm run build
```

## Staging Deployment
```bash
npx wrangler d1 migrations apply pixus-staging-memory --env staging --remote
npx wrangler deploy --env staging
```
