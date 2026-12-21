import { describe, expect, it } from 'vitest';
import { listAdaptersByState, PIXUS_ADAPTER_REGISTRY } from '../adapters/registry.js';

describe('Pixus Unified Adapter Registry', () => {
  it('never claims disconnected third-party ChatGPT catalog plugins are connected', () => {
    const ext = PIXUS_ADAPTER_REGISTRY.find((a) => a.id === 'chatgpt-third-party-connectors');
    expect(ext).toBeDefined();
    expect(ext?.connectionState).toBe('disconnected');
    expect(ext?.grantedScopes).toEqual([]);
  });

  it('lists connected adapters honestly', () => {
    const connected = listAdaptersByState('connected');
    expect(connected.map((c) => c.id)).toContain('pixus-mcp-server');
    expect(connected.map((c) => c.id)).toContain('cloudflare-d1-kv');
  });
});
