-- Pixus Automation v3.1.0 Google OIDC, Access Control & Creator Portal
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL DEFAULT 'ws-1',
  email TEXT NOT NULL,
  display_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email);

CREATE TABLE IF NOT EXISTS oauth_identities (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_sub TEXT NOT NULL,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_oauth_provider_sub ON oauth_identities(provider, provider_sub);

CREATE TABLE IF NOT EXISTS application_sessions (
  session_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  csrf_token TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON application_sessions(user_id);

CREATE TABLE IF NOT EXISTS access_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  requested_at TEXT NOT NULL,
  reviewed_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS user_roles (
  user_id TEXT NOT NULL,
  role TEXT NOT NULL,
  assigned_at TEXT NOT NULL,
  PRIMARY KEY (user_id, role),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS portal_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT OR IGNORE INTO portal_settings (key, value, updated_at)
VALUES ('registration_mode', 'INVITE_ONLY', '2026-12-21T00:00:00.000Z');

CREATE TABLE IF NOT EXISTS support_requests (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  category TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_support_tenant ON support_requests(tenant_id, workspace_id);

CREATE TABLE IF NOT EXISTS creator_profile (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  bio TEXT NOT NULL,
  roadmap_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT OR IGNORE INTO creator_profile (id, name, bio, roadmap_json, updated_at)
VALUES (
  'default',
  'Pixus Creator',
  'Building modular, governed AI automation systems. Configure your creator biography in Owner Admin.',
  '["Phase 1: Core & Auth Hardening","Phase 2: Durable D1 Memory & Workflows","Phase 3: Capability Discovery & Marketplace"]',
  '2026-12-21T00:00:00.000Z'
);

CREATE TABLE IF NOT EXISTS creator_links (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  category TEXT NOT NULL,
  url TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO creator_links (id, label, category, url, sort_order) VALUES
  ('lnk-github', 'GitHub', 'social', '#configure-github-url', 1),
  ('lnk-linkedin', 'LinkedIn', 'social', '#configure-linkedin-url', 2),
  ('lnk-x', 'X / Twitter', 'social', '#configure-x-url', 3),
  ('lnk-instagram', 'Instagram', 'social', '#configure-instagram-url', 4),
  ('lnk-facebook', 'Facebook', 'social', '#configure-facebook-url', 5);
