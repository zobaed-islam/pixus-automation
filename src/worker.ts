export interface Env {
  PIXUS_MEMORY_DB: {
    prepare: (query: string) => { first: () => Promise<unknown> };
  };
  PIXUS_CONFIG_KV: {
    get: (key: string) => Promise<string | null>;
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      const d1Check = await env.PIXUS_MEMORY_DB.prepare('SELECT 1 AS ok').first();
      const kvCheck = await env.PIXUS_CONFIG_KV.get('pixus:health');
      return Response.json({
        status: 'ok',
        mode: 'local-emulation',
        d1: d1Check,
        kv: kvCheck,
      });
    }
    return Response.json({ service: 'pixus-automation-staging', version: '3.1.0' });
  },
};
