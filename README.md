# Pixus Automation v3.1.0

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/zobaed-islam/pixus-automation/tree/master)

**Governed Multi-Tenant AI Orchestration, Onboarding & Remote MCP Platform**

Pixus Automation is a Cloudflare Workers + D1 + KV platform that unifies your AI ecosystem with tenant-scoped memory, capability discovery, User Acceptance Gate (UAG) approvals, intelligent onboarding, and a Remote MCP + OAuth 2.1 server.

## Key Capabilities
- **Remote MCP Server (`/mcp`)**: OAuth 2.1 + PKCE (`S256`) + Dynamic Client Registration (`/oauth/register`) + Refresh Token rotation.
- **Intelligent Onboarding (`/onboarding`, `/api/onboarding/*`)**: 10-question core interview, 5–20 adaptive gap questions, duplicate-aware system discovery, and D1 persistence (`0005_onboarding.sql`).
- **Capability Discovery & UAG (`src/modules/discovery.ts`)**: 13 host capability flags, 100-point scoring, version/checksum-bound acceptance, and rollback.
- **Tenant-Scoped Memory & Governance (`src/memory/store.ts`, `src/governance/policy.ts`)**: Strict tenant isolation, `UNTRUSTED_DATA` tagging, and budget enforcement.
- **Auth & Portal (`/login`, `/auth/google`, `/auth/github`, `/welcome`, `/admin`)**: Separate website login (Google OIDC / GitHub OAuth) and SHA-256 hashed D1 `auth_tokens` (`withSession('first-primary')`).

## ChatGPT / MCP Initiation Prompt
```text
Initialize Pixus Automation v3.1.0 for this session.

1. Run `pixus_auth_status` first and report whether the connector is connected, expired, revoked, or unauthorized.
2. If unauthorized, guide me through OAuth authorization at:
   https://pixus-automation-staging.pixelpie-memory.workers.dev/mcp
3. Once connected, start the Pixus Stage 1 Core Onboarding interview (10 questions, one at a time) and save my progress.
4. Do not claim any external tool is connected unless verified.
```

## One-Prompt Self-Deploy (ChatGPT + Cloudflare + GitHub)
```text
Keep every reply under 50 words. Never print setup guides.
Connect GitHub and Cloudflare through native UI/plugins if needed; if Cloudflare is missing, ask me to connect the official Cloudflare plugin/MCP first and wait.
Deploy `zobaed-islam/pixus-automation` v3.1.0 to my Cloudflare: create D1 `pixus-memory`, KV `PIXUS_CONFIG_KV`, apply migrations `0001`–`0005`, verify, and return only my working `/mcp` URL. Never expose secrets.
```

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
