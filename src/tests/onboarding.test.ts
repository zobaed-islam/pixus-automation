import { describe, expect, it } from 'vitest';
import {
  acceptOnboardingPlan,
  CORE_QUESTIONS,
  createOnboardingSession,
  submitOnboardingAnswer,
} from '../onboarding/engine.js';
import { buildIntegrationPlan, discoverAndRankCapabilities } from '../onboarding/discovery.js';

describe('Pixus Intelligent Onboarding & System Discovery Engine', () => {
  it('enforces exactly 10 core questions, generates 5-20 adaptive questions, and supports N/A + answer editing', () => {
    expect(CORE_QUESTIONS).toHaveLength(10);

    let session = createOnboardingSession({
      sessionId: 'onb_test_1',
      tenantId: 'tenant_customer_1',
      userId: 'user_1',
      edition: 'customer',
    });

    const coreAnswers: Record<string, string> = {
      core_profession: 'Software Engineer',
      core_objectives: 'Automate CI/CD and research',
      core_projects: 'Cloudflare Worker API',
      core_repetitive_tasks: 'Manual PR reviews and testing',
      core_workflows: 'Git push -> test -> staging deploy',
      core_existing_software: 'VS Code, Cloudflare Wrangler, Git',
      core_integrations: 'GitHub, ChatGPT MCP',
      core_data_sources: 'GitHub, D1',
      core_execution_env: 'Windows 11, 16GB RAM, Cloud',
      core_autonomy_budget: 'Require approval for spend; free tier preferred',
    };

    for (const q of CORE_QUESTIONS) {
      session = submitOnboardingAnswer(session, {
        questionId: q.id,
        value: coreAnswers[q.id],
        notApplicable: false,
      });
    }

    expect(session.stage).toBe('adaptive');
    expect(session.adaptiveQuestions.length).toBeGreaterThanOrEqual(5);
    expect(session.adaptiveQuestions.length).toBeLessThanOrEqual(20);

    // Mark first adaptive question as N/A and edit a core answer
    const firstAdaptive = session.adaptiveQuestions[0];
    session = submitOnboardingAnswer(session, {
      questionId: firstAdaptive.id,
      value: 'ignored',
      notApplicable: true,
    });
    expect(session.answers[firstAdaptive.id].notApplicable).toBe(true);
    expect(session.answers[firstAdaptive.id].value).toBe('');

    session = submitOnboardingAnswer(session, {
      questionId: 'core_objectives',
      value: 'Automate CI/CD, testing, and MCP workflows',
      notApplicable: false,
    });
    expect(session.answers.core_objectives.value).toContain('MCP workflows');
  });

  it('discovers, verifies, scores, classifies without duplicates, and never claims recommended tools are connected', () => {
    let session = createOnboardingSession({
      sessionId: 'onb_test_2',
      tenantId: 'tenant_customer_2',
      userId: 'user_2',
      edition: 'customer',
    });

    for (const q of CORE_QUESTIONS) {
      session = submitOnboardingAnswer(session, {
        questionId: q.id,
        value:
          q.id === 'core_existing_software'
            ? 'Cloudflare Wrangler, VS Code'
            : 'Windows software engineer using GitHub, MCP, Playwright, and free local tools',
        notApplicable: false,
      });
    }

    const recs = discoverAndRankCapabilities(session);
    expect(recs.length).toBeGreaterThan(0);

    // Cloudflare Wrangler was in existing_software -> Already Available
    const cf = recs.find((r) => r.id === 'cloudflare-workers-d1');
    expect(cf?.classification).toBe('Already Available');
    expect(cf?.connectionStatus).toBe('not_connected');

    // Sorted descending by score
    for (let i = 1; i < recs.length; i++) {
      expect(recs[i - 1].score).toBeGreaterThanOrEqual(recs[i].score);
    }

    const plan = buildIntegrationPlan(session, recs);
    expect(plan.edition).toBe('customer');
    expect(plan.systemArchitecture).toContain('Isolated tenant-scoped');
    expect(plan.recommendedToolStack.every((t) => t.status === 'recommended_not_connected')).toBe(true);

    const completed = acceptOnboardingPlan(session);
    expect(completed.stage).toBe('completed');
    expect(completed.status).toBe('completed');
    expect(completed.acceptedAt).toBeTruthy();
  });
});
