-- Migration 0005: Pixus Intelligent Onboarding and System Discovery Engine
CREATE TABLE IF NOT EXISTS onboarding_sessions (
  session_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  edition TEXT NOT NULL CHECK (edition IN ('personal', 'customer')),
  version INTEGER NOT NULL DEFAULT 1,
  stage TEXT NOT NULL CHECK (stage IN ('core', 'adaptive', 'discovery', 'plan', 'completed')),
  status TEXT NOT NULL CHECK (status IN ('in_progress', 'paused', 'accepted', 'completed')),
  privacy_opt_out_telemetry INTEGER NOT NULL DEFAULT 1,
  answers_json TEXT NOT NULL DEFAULT '{}',
  adaptive_questions_json TEXT NOT NULL DEFAULT '[]',
  recommendations_json TEXT NOT NULL DEFAULT '[]',
  integration_plan_json TEXT NOT NULL DEFAULT '{}',
  accepted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_onboarding_tenant_user ON onboarding_sessions(tenant_id, user_id, status);
