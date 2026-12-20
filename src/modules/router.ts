import type { Budget } from '../contracts/v1.js';
import { assertBudgetAvailable } from '../governance/policy.js';

export interface ModelProvider {
  name: string;
  costPerCallUsd: number;
  invoke: (prompt: string) => Promise<{ text: string; schemaValid: boolean }>;
}

export async function invokeWithFallback(
  providers: ModelProvider[],
  prompt: string,
  budget: Budget,
): Promise<{ provider: string; text: string }> {
  if (providers.length === 0) {
    throw new Error('No providers configured');
  }

  let lastError = 'Unknown provider failure';
  for (const provider of providers) {
    assertBudgetAvailable(budget, provider.costPerCallUsd);
    try {
      const res = await provider.invoke(prompt);
      if (!res.schemaValid) {
        lastError = `Provider ${provider.name} returned invalid schema`;
        continue;
      }
      budget.spentUsd += provider.costPerCallUsd;
      return { provider: provider.name, text: res.text };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  throw new Error(`All providers failed: ${lastError}`);
}
