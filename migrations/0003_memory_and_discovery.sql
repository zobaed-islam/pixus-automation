-- Pixus Automation v3.1.0 Tenant-Scoped Memory & Discovery Persistence
CREATE TABLE IF NOT EXISTS memory_nodes (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  type TEXT NOT NULL,
  content TEXT NOT NULL,
  assertion_status TEXT NOT NULL,
  confidence REAL NOT NULL,
  source_ref TEXT NOT NULL,
  untrusted INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, workspace_id, id)
);

CREATE TABLE IF NOT EXISTS discovery_proposals (
  candidate_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  state TEXT NOT NULL,
  total_score INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, workspace_id, candidate_id)
);
