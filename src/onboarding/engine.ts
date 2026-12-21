import { z } from 'zod';

export type OnboardingEdition = 'personal' | 'customer';
export type OnboardingStage = 'core' | 'adaptive' | 'discovery' | 'plan' | 'completed';
export type OnboardingStatus = 'in_progress' | 'paused' | 'accepted' | 'completed';

export interface OnboardingQuestion {
  id: string;
  stage: 'core' | 'adaptive';
  category: string;
  prompt: string;
  required: boolean;
}

export interface OnboardingAnswer {
  questionId: string;
  value: string;
  notApplicable: boolean;
  updatedAt: string;
}

export interface OnboardingSession {
  sessionId: string;
  tenantId: string;
  userId: string;
  edition: OnboardingEdition;
  version: number;
  stage: OnboardingStage;
  status: OnboardingStatus;
  privacyOptOutTelemetry: boolean;
  answers: Record<string, OnboardingAnswer>;
  adaptiveQuestions: OnboardingQuestion[];
  acceptedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export const AnswerInputSchema = z.object({
  questionId: z.string().min(1),
  value: z.string().default(''),
  notApplicable: z.boolean().default(false),
});

export const CORE_QUESTIONS: readonly OnboardingQuestion[] = [
  { id: 'core_profession', stage: 'core', category: 'profession', prompt: 'What is your primary profession, role, or domain?', required: true },
  { id: 'core_objectives', stage: 'core', category: 'objectives', prompt: 'What are your top 1-3 objectives for using Pixus?', required: true },
  { id: 'core_projects', stage: 'core', category: 'projects', prompt: 'What active projects are you currently building or managing?', required: true },
  { id: 'core_repetitive_tasks', stage: 'core', category: 'repetitive_tasks', prompt: 'Which repetitive tasks consume most of your time?', required: true },
  { id: 'core_workflows', stage: 'core', category: 'workflows', prompt: 'Describe your current end-to-end workflows (from trigger to output).', required: true },
  { id: 'core_existing_software', stage: 'core', category: 'existing_software', prompt: 'Which software, IDEs, CLIs, or AI tools do you already use?', required: true },
  { id: 'core_integrations', stage: 'core', category: 'integrations', prompt: 'Which external APIs, MCP servers, or platforms must Pixus connect to?', required: true },
  { id: 'core_data_sources', stage: 'core', category: 'data_sources', prompt: 'Where do your primary data sources live (local files, D1, Postgres, Drive, Git)?', required: true },
  { id: 'core_execution_env', stage: 'core', category: 'execution_env', prompt: 'What is your execution environment (OS, hardware, cloud vs local)?', required: true },
  { id: 'core_autonomy_budget', stage: 'core', category: 'autonomy_budget', prompt: 'What autonomy boundaries, approval rules, and monthly budget limits apply?', required: true },
];

const ADAPTIVE_BANK: Array<{
  id: string;
  category: string;
  match: (text: string) => boolean;
  prompt: string;
}> = [
  { id: 'adp_git_ci', category: 'engineering', match: (t) => /dev|engineer|code|software|git|api/.test(t), prompt: 'Which Git hosting and CI/CD pipelines do you use (GitHub, GitLab, Actions)?' },
  { id: 'adp_runtime_lang', category: 'engineering', match: (t) => /dev|engineer|code|typescript|python|node/.test(t), prompt: 'What primary languages and package managers are in your stack?' },
  { id: 'adp_cloud_infra', category: 'infrastructure', match: (t) => /cloud|worker|docker|k8s|aws|cloudflare/.test(t), prompt: 'Do you require isolated staging environments before production deploys?' },
  { id: 'adp_mcp_clients', category: 'integrations', match: (t) => /mcp|chatgpt|claude|cursor|codex|agent/.test(t), prompt: 'Which AI clients or MCP hosts will invoke Pixus tools?' },
  { id: 'adp_data_compliance', category: 'security', match: (t) => /data|customer|health|finance|pii|gdpr/.test(t), prompt: 'What data residency, PII redaction, or compliance rules apply?' },
  { id: 'adp_local_gpu', category: 'hardware', match: (t) => /local|llm|ollama|gpu|windows|mac|linux/.test(t), prompt: 'What RAM/VRAM and local model constraints exist on your machine?' },
  { id: 'adp_auth_sso', category: 'security', match: (t) => /auth|login|oauth|sso|team|multi/.test(t), prompt: 'Do you need multi-tenant RBAC, Google OIDC, or invite-only access?' },
  { id: 'adp_docs_kb', category: 'knowledge', match: (t) => /doc|note|obsidian|notion|research|write/.test(t), prompt: 'How should Pixus index and cite your knowledge base or notes?' },
  { id: 'adp_scheduling', category: 'automation', match: (t) => /schedule|cron|daily|report|monitor/.test(t), prompt: 'Which workflows should run on a schedule versus manual approval?' },
  { id: 'adp_cost_caps', category: 'budget', match: (t) => /budget|cost|free|limit|spend/.test(t), prompt: 'Should Pixus hard-stop paid API calls when a daily/monthly cap is reached?' },
  { id: 'adp_rollback', category: 'reliability', match: (t) => /deploy|release|prod|rollback|backup/.test(t), prompt: 'What rollback and backup retention policy do you require?' },
  { id: 'adp_notifications', category: 'operations', match: (t) => /alert|slack|email|discord|notify/.test(t), prompt: 'Where should Pixus send approval requests or failure alerts?' },
];

export function generateAdaptiveQuestions(
  answers: Record<string, OnboardingAnswer>,
  edition: OnboardingEdition
): OnboardingQuestion[] {
  const combined = Object.values(answers)
    .filter((a) => !a.notApplicable)
    .map((a) => a.value.toLowerCase())
    .join(' ');

  const selected: OnboardingQuestion[] = [];
  for (const item of ADAPTIVE_BANK) {
    if (answers[item.id]) continue; // Never repeat answered questions
    if (item.match(combined) || selected.length < 5) {
      selected.push({
        id: item.id,
        stage: 'adaptive',
        category: item.category,
        prompt: item.prompt,
        required: false,
      });
    }
    if (selected.length >= 20) break;
  }

  // Ensure 5..20 range when unanswered questions remain
  if (selected.length < 5) {
    for (const item of ADAPTIVE_BANK) {
      if (answers[item.id] || selected.some((s) => s.id === item.id)) continue;
      selected.push({
        id: item.id,
        stage: 'adaptive',
        category: item.category,
        prompt: item.prompt,
        required: false,
      });
      if (selected.length >= 5) break;
    }
  }

  // Customer Edition never injects owner-specific questions
  if (edition === 'customer') {
    return selected.slice(0, 20);
  }
  return selected.slice(0, 20);
}

export function createOnboardingSession(params: {
  sessionId: string;
  tenantId: string;
  userId: string;
  edition: OnboardingEdition;
  privacyOptOutTelemetry?: boolean;
}): OnboardingSession {
  const now = new Date().toISOString();
  return {
    sessionId: params.sessionId,
    tenantId: params.tenantId,
    userId: params.userId,
    edition: params.edition,
    version: 1,
    stage: 'core',
    status: 'in_progress',
    privacyOptOutTelemetry: params.privacyOptOutTelemetry ?? true,
    answers: {},
    adaptiveQuestions: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function submitOnboardingAnswer(
  session: OnboardingSession,
  input: z.infer<typeof AnswerInputSchema>
): OnboardingSession {
  const now = new Date().toISOString();
  const updatedAnswers: Record<string, OnboardingAnswer> = {
    ...session.answers,
    [input.questionId]: {
      questionId: input.questionId,
      value: input.notApplicable ? '' : input.value.trim(),
      notApplicable: input.notApplicable,
      updatedAt: now,
    },
  };

  const coreDone = CORE_QUESTIONS.every((q) => Boolean(updatedAnswers[q.id]));
  let stage: OnboardingStage = session.stage;
  let adaptiveQuestions = session.adaptiveQuestions;

  if (coreDone && session.stage === 'core') {
    stage = 'adaptive';
    adaptiveQuestions = generateAdaptiveQuestions(updatedAnswers, session.edition);
  } else if (coreDone && stage === 'adaptive') {
    const allAdaptiveAnswered = adaptiveQuestions.every((q) => Boolean(updatedAnswers[q.id]));
    if (allAdaptiveAnswered) {
      stage = 'discovery';
    }
  }

  return {
    ...session,
    answers: updatedAnswers,
    adaptiveQuestions,
    stage,
    updatedAt: now,
  };
}

export function acceptOnboardingPlan(session: OnboardingSession): OnboardingSession {
  const now = new Date().toISOString();
  return {
    ...session,
    stage: 'completed',
    status: 'completed',
    acceptedAt: now,
    updatedAt: now,
  };
}
