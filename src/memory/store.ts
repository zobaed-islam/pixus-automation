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
