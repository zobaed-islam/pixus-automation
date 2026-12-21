import { MemoryNodeSchema, type MemoryNode, type TenantScope } from '../contracts/v1.js';
import { assertTenantAccess } from '../governance/policy.js';

export interface RetrievedMemory {
  node: MemoryNode;
  provenance: {
    sourceRef: string;
    assertionStatus: MemoryNode['assertionStatus'];
    confidence: number;
  };
  trustBoundary: 'UNTRUSTED_DATA';
}

export class TenantMemoryStore {
  private nodes = new Map<string, MemoryNode>();

  put(actor: TenantScope, raw: MemoryNode): MemoryNode {
    const node = MemoryNodeSchema.parse(raw);
    assertTenantAccess(actor, node);
    this.nodes.set(this.key(node.tenantId, node.workspaceId, node.id), {
      ...node,
      untrusted: true,
    });
    return node;
  }

  get(actor: TenantScope, id: string): RetrievedMemory | null {
    const found = this.nodes.get(this.key(actor.tenantId, actor.workspaceId, id));
    if (!found) return null;
    assertTenantAccess(actor, found);
    return this.wrapUntrusted(found);
  }

  search(actor: TenantScope, query: string): RetrievedMemory[] {
    const q = query.toLowerCase();
    const results: RetrievedMemory[] = [];
    for (const node of this.nodes.values()) {
      if (node.tenantId === actor.tenantId && node.workspaceId === actor.workspaceId) {
        if (node.content.toLowerCase().includes(q)) {
          results.push(this.wrapUntrusted(node));
        }
      }
    }
    return results;
  }

  exportForTenant(actor: TenantScope): MemoryNode[] {
    return Array.from(this.nodes.values()).filter(
      (n) => n.tenantId === actor.tenantId && n.workspaceId === actor.workspaceId,
    );
  }

  deleteForTenant(actor: TenantScope, id: string): boolean {
    const k = this.key(actor.tenantId, actor.workspaceId, id);
    const existing = this.nodes.get(k);
    if (!existing) return false;
    assertTenantAccess(actor, existing);
    return this.nodes.delete(k);
  }

  private wrapUntrusted(node: MemoryNode): RetrievedMemory {
    return {
      node: { ...node, untrusted: true },
      provenance: {
        sourceRef: node.sourceRef,
        assertionStatus: node.assertionStatus,
        confidence: node.confidence,
      },
      trustBoundary: 'UNTRUSTED_DATA',
    };
  }

  private key(tenantId: string, workspaceId: string, id: string): string {
    return `${tenantId}::${workspaceId}::${id}`;
  }
}

export interface D1DatabaseLike {
  prepare(query: string): {
    bind(...values: unknown[]): {
      run?(): Promise<unknown>;
      all?<T = unknown>(): Promise<{ results: T[] }>;
      first?<T = unknown>(): Promise<T | null>;
    };
  };
}

export class D1TenantMemoryStore {
  constructor(private db: D1DatabaseLike) {}

  async put(actor: TenantScope, raw: MemoryNode): Promise<MemoryNode> {
    const node = MemoryNodeSchema.parse(raw);
    assertTenantAccess(actor, node);
    await this.db
      .prepare(
        `INSERT OR REPLACE INTO memory_nodes
         (id, tenant_id, workspace_id, content, source_ref, assertion_status, confidence, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        node.id,
        node.tenantId,
        node.workspaceId,
        node.content,
        node.sourceRef,
        node.assertionStatus,
        node.confidence,
        new Date().toISOString(),
      )
      .run?.();
    return { ...node, untrusted: true };
  }

  async search(actor: TenantScope, query: string): Promise<RetrievedMemory[]> {
    const res = await this.db
      .prepare(
        `SELECT id, tenant_id, workspace_id, content, source_ref, assertion_status, confidence, created_at
         FROM memory_nodes
         WHERE tenant_id = ? AND workspace_id = ? AND LOWER(content) LIKE ?
         ORDER BY created_at DESC LIMIT 50`,
      )
      .bind(actor.tenantId, actor.workspaceId, `%${query.toLowerCase()}%`)
      .all?.<{
        id: string;
        tenant_id: string;
        workspace_id: string;
        content: string;
        source_ref: string;
        assertion_status: MemoryNode['assertionStatus'];
        confidence: number;
        created_at: string;
      }>();

    return (res?.results ?? []).map((row) => ({
      node: {
        id: row.id,
        tenantId: row.tenant_id,
        workspaceId: row.workspace_id,
        type: 'CLAIM',
        content: row.content,
        sourceRef: row.source_ref,
        assertionStatus: row.assertion_status,
        confidence: row.confidence,
        createdAt: row.created_at,
        untrusted: true,
      },
      provenance: {
        sourceRef: row.source_ref,
        assertionStatus: row.assertion_status,
        confidence: row.confidence,
      },
      trustBoundary: 'UNTRUSTED_DATA',
    }));
  }
}
