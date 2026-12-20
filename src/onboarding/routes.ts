import {
  acceptOnboardingPlan,
  AnswerInputSchema,
  CORE_QUESTIONS,
  createOnboardingSession,
  submitOnboardingAnswer,
  type OnboardingEdition,
  type OnboardingSession,
} from './engine.js';
import { buildIntegrationPlan, discoverAndRankCapabilities } from './discovery.js';

export function renderOnboardingPage(edition: OnboardingEdition): string {
  const title = edition === 'personal' ? 'Pixus Personal Onboarding' : 'Pixus Customer Onboarding';
  const favicon = `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128'><path d='M64 14C42 14 25 31 25 53C25 65 30 76 39 83C34 71 36 56 45 46C55 35 71 32 85 38C78 23 72 14 64 14Z' fill='%23F0EEE6'/><path d='M64 46L67.2 58.8L78 51L70.2 61.8L83 64L70.2 66.2L78 77L67.2 69.2L64 82L60.8 69.2L50 77L57.8 66.2L45 64L57.8 61.8L50 51L60.8 58.8Z' fill='%230047FF'/></svg>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" href="${favicon}">
<title>${title}</title>
<style>
body{font-family:'Outfit',system-ui,sans-serif;background:#090909;color:#F0EEE6;margin:0;padding:24px}
.wrap{max-width:760px;margin:0 auto;background:#1A1A1A;border:1px solid #2a2a2a;border-radius:12px;padding:28px}
.brand{display:flex;align-items:center;gap:12px;margin-bottom:16px}
.badge{display:inline-block;padding:4px 10px;border-radius:999px;background:#0047FF;color:#F5F5F5;font-family:'JetBrains Mono',monospace;font-size:12px}
textarea{width:100%;padding:10px;border-radius:8px;border:1px solid #333;background:#090909;color:#F0EEE6;box-sizing:border-box}
button{padding:10px 16px;border:0;border-radius:8px;background:#0047FF;color:#F5F5F5;font-weight:600;cursor:pointer;margin-right:8px}
button.secondary{background:#262626}
</style></head>
<body><div class="wrap">
<div class="brand"><svg width="36" height="36" viewBox="0 0 128 128" fill="none"><path d="M64 14C42 14 25 31 25 53C25 65 30 76 39 83C34 71 36 56 45 46C55 35 71 32 85 38C78 23 72 14 64 14Z" fill="#F0EEE6"/><path d="M21 89C32 108 56 114 75 103C85 97 92 87 94 76C86 86 72 92 59 89C45 86 34 74 32 59C23 71 17 82 21 89Z" fill="#F0EEE6" opacity="0.92"/><path d="M107 89C118 70 112 46 93 35C83 29 71 28 60 32C73 34 85 43 89 56C93 70 88 85 76 94C91 96 103 96 107 89Z" fill="#F0EEE6" opacity="0.86"/><path d="M64 46L67.2 58.8L78 51L70.2 61.8L83 64L70.2 66.2L78 77L67.2 69.2L64 82L60.8 69.2L50 77L57.8 66.2L45 64L57.8 61.8L50 51L60.8 58.8Z" fill="#0047FF"/></svg><span class="badge">${edition.toUpperCase()} EDITION • v1</span></div>
<h1>${title}</h1>
<p>Complete the 10-question core interview, adaptive gap questions, and system discovery before executing your first task.</p>
<div id="status">Use <code>POST /api/onboarding/session</code> to start or resume your persistent session.</div>
</div></body></html>`;
}

export async function handleOnboardingApi(
  request: Request,
  db: {
    prepare: (q: string) => {
      bind: (...v: unknown[]) => {
        first: <T = unknown>() => Promise<T | null>;
        run: () => Promise<unknown>;
      };
    };
  },
  actor: { tenantId: string; userId: string },
  edition: OnboardingEdition
): Promise<Response> {
  const url = new URL(request.url);
  const json = (d: unknown, s = 200) =>
    new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json' } });

  if (url.pathname === '/api/onboarding/session' && request.method === 'POST') {
    const existing = await db
      .prepare('SELECT * FROM onboarding_sessions WHERE tenant_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1')
      .bind(actor.tenantId, actor.userId)
      .first<Record<string, unknown>>();

    if (existing) {
      const session: OnboardingSession = {
        sessionId: String(existing.session_id),
        tenantId: String(existing.tenant_id),
        userId: String(existing.user_id),
        edition: existing.edition as OnboardingEdition,
        version: Number(existing.version),
        stage: existing.stage as OnboardingSession['stage'],
        status: existing.status as OnboardingSession['status'],
        privacyOptOutTelemetry: Boolean(existing.privacy_opt_out_telemetry),
        answers: JSON.parse(String(existing.answers_json ?? '{}')),
        adaptiveQuestions: JSON.parse(String(existing.adaptive_questions_json ?? '[]')),
        acceptedAt: existing.accepted_at ? String(existing.accepted_at) : undefined,
        createdAt: String(existing.created_at),
        updatedAt: String(existing.updated_at),
      };
      return json({ resumed: true, session, coreQuestions: CORE_QUESTIONS });
    }

    const sessionId = `onb_${crypto.randomUUID()}`;
    const session = createOnboardingSession({
      sessionId,
      tenantId: actor.tenantId,
      userId: actor.userId,
      edition,
    });
    await db
      .prepare(
        'INSERT INTO onboarding_sessions (session_id, tenant_id, user_id, edition, version, stage, status, privacy_opt_out_telemetry, answers_json, adaptive_questions_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(
        session.sessionId,
        session.tenantId,
        session.userId,
        session.edition,
        session.version,
        session.stage,
        session.status,
        session.privacyOptOutTelemetry ? 1 : 0,
        JSON.stringify(session.answers),
        JSON.stringify(session.adaptiveQuestions)
      )
      .run();

    return json({ resumed: false, session, coreQuestions: CORE_QUESTIONS }, 201);
  }

  if (url.pathname === '/api/onboarding/answer' && request.method === 'POST') {
    const body = (await request.json()) as { sessionId?: string } & Record<string, unknown>;
    const parsed = AnswerInputSchema.safeParse(body);
    if (!parsed.success || !body.sessionId) {
      return json({ error: 'Invalid answer payload' }, 400);
    }
    const row = await db
      .prepare('SELECT * FROM onboarding_sessions WHERE session_id = ? AND tenant_id = ?')
      .bind(body.sessionId, actor.tenantId)
      .first<Record<string, unknown>>();
    if (!row) return json({ error: 'Session not found' }, 404);

    const current: OnboardingSession = {
      sessionId: String(row.session_id),
      tenantId: String(row.tenant_id),
      userId: String(row.user_id),
      edition: row.edition as OnboardingEdition,
      version: Number(row.version),
      stage: row.stage as OnboardingSession['stage'],
      status: row.status as OnboardingSession['status'],
      privacyOptOutTelemetry: Boolean(row.privacy_opt_out_telemetry),
      answers: JSON.parse(String(row.answers_json ?? '{}')),
      adaptiveQuestions: JSON.parse(String(row.adaptive_questions_json ?? '[]')),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };

    const updated = submitOnboardingAnswer(current, parsed.data);
    await db
      .prepare(
        'UPDATE onboarding_sessions SET stage = ?, answers_json = ?, adaptive_questions_json = ?, updated_at = ? WHERE session_id = ? AND tenant_id = ?'
      )
      .bind(
        updated.stage,
        JSON.stringify(updated.answers),
        JSON.stringify(updated.adaptiveQuestions),
        updated.updatedAt,
        updated.sessionId,
        actor.tenantId
      )
      .run();

    return json({ session: updated });
  }

  if (url.pathname === '/api/onboarding/discover' && request.method === 'POST') {
    const body = (await request.json()) as { sessionId?: string };
    if (!body.sessionId) return json({ error: 'sessionId required' }, 400);
    const row = await db
      .prepare('SELECT * FROM onboarding_sessions WHERE session_id = ? AND tenant_id = ?')
      .bind(body.sessionId, actor.tenantId)
      .first<Record<string, unknown>>();
    if (!row) return json({ error: 'Session not found' }, 404);

    const current: OnboardingSession = {
      sessionId: String(row.session_id),
      tenantId: String(row.tenant_id),
      userId: String(row.user_id),
      edition: row.edition as OnboardingEdition,
      version: Number(row.version),
      stage: row.stage as OnboardingSession['stage'],
      status: row.status as OnboardingSession['status'],
      privacyOptOutTelemetry: Boolean(row.privacy_opt_out_telemetry),
      answers: JSON.parse(String(row.answers_json ?? '{}')),
      adaptiveQuestions: JSON.parse(String(row.adaptive_questions_json ?? '[]')),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };

    const recommendations = discoverAndRankCapabilities(current);
    const plan = buildIntegrationPlan(current, recommendations);
    await db
      .prepare(
        'UPDATE onboarding_sessions SET stage = ?, recommendations_json = ?, integration_plan_json = ?, updated_at = ? WHERE session_id = ? AND tenant_id = ?'
      )
      .bind('plan', JSON.stringify(recommendations), JSON.stringify(plan), new Date().toISOString(), current.sessionId, actor.tenantId)
      .run();

    return json({ recommendations, plan });
  }

  if (url.pathname === '/api/onboarding/accept' && request.method === 'POST') {
    const body = (await request.json()) as { sessionId?: string };
    if (!body.sessionId) return json({ error: 'sessionId required' }, 400);
    const row = await db
      .prepare('SELECT * FROM onboarding_sessions WHERE session_id = ? AND tenant_id = ?')
      .bind(body.sessionId, actor.tenantId)
      .first<Record<string, unknown>>();
    if (!row) return json({ error: 'Session not found' }, 404);

    const current: OnboardingSession = {
      sessionId: String(row.session_id),
      tenantId: String(row.tenant_id),
      userId: String(row.user_id),
      edition: row.edition as OnboardingEdition,
      version: Number(row.version),
      stage: row.stage as OnboardingSession['stage'],
      status: row.status as OnboardingSession['status'],
      privacyOptOutTelemetry: Boolean(row.privacy_opt_out_telemetry),
      answers: JSON.parse(String(row.answers_json ?? '{}')),
      adaptiveQuestions: JSON.parse(String(row.adaptive_questions_json ?? '[]')),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };

    const completed = acceptOnboardingPlan(current);
    await db
      .prepare(
        'UPDATE onboarding_sessions SET stage = ?, status = ?, accepted_at = ?, updated_at = ? WHERE session_id = ? AND tenant_id = ?'
      )
      .bind(completed.stage, completed.status, completed.acceptedAt ?? null, completed.updatedAt, completed.sessionId, actor.tenantId)
      .run();

    return json({ session: completed });
  }

  return json({ error: 'Not found' }, 404);
}
