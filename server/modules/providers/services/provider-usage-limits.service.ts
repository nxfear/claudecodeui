import { query } from '@anthropic-ai/claude-agent-sdk';
import type { SDKControlGetUsageResponse } from '@anthropic-ai/claude-agent-sdk';

import { askIdleClaude } from '@/modules/providers/list/claude/claude-idle-query.js';
import type { LLMProvider } from '@/shared/types.js';

const USAGE_TIMEOUT_MS = 20_000;
/** How long an answer is reused: every chat asks after every reply, and each lookup starts a CLI. */
const USAGE_TTL_MS = 60_000;

/** One limit of the account's plan: how much of it is used and when it starts over. */
type UsageLimitWindow = {
  kind: 'fiveHour' | 'sevenDay' | 'model';
  /** The model a weekly limit of its own applies to; null for a limit on all models. */
  model: string | null;
  usedPercent: number;
  resetsAt: string | null;
};

type UsageLimitsDependencies = {
  startQuery?: typeof query;
  now?: () => number;
};

function readWindows(usage: SDKControlGetUsageResponse): UsageLimitWindow[] | null {
  const limits = usage.rate_limits;
  const windows = [
    { kind: 'fiveHour' as const, model: null, window: limits?.five_hour },
    { kind: 'sevenDay' as const, model: null, window: limits?.seven_day },
    ...(limits?.model_scoped ?? []).map((window) => ({ kind: 'model' as const, model: window.display_name, window })),
  ].flatMap(({ kind, model, window }) => (
    typeof window?.utilization === 'number'
      ? [{ kind, model, usedPercent: window.utilization, resetsAt: window.resets_at }]
      : []
  ));
  return windows.length > 0 ? windows : null;
}

/**
 * Reads how much of the account's plan is used. Only Claude Code reports it; the
 * answer is null for every other agent, for an account without plan limits, such
 * as an API key, and when the CLI cannot say. Exported for its tests, which
 * replace the CLI and the clock.
 */
export function createProviderUsageLimitsService({ startQuery = query, now = Date.now }: UsageLimitsDependencies = {}) {
  let latest: { askedAt: number; windows: Promise<UsageLimitWindow[] | null> } | null = null;

  const readClaudeLimits = async (): Promise<UsageLimitWindow[] | null> => readWindows(await askIdleClaude({
    startQuery,
    ask: (cli) => cli.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
    timeoutMs: USAGE_TIMEOUT_MS,
    timeoutMessage: 'The Claude Code CLI did not report its usage limits in time.',
  }));

  return {
    async getUsageLimits(provider: LLMProvider): Promise<UsageLimitWindow[] | null> {
      if (provider !== 'claude') {
        return null;
      }
      if (!latest || now() - latest.askedAt >= USAGE_TTL_MS) {
        latest = { askedAt: now(), windows: readClaudeLimits().catch((error: unknown) => {
          // The request is experimental, so a CLI that lacks it is expected.
          console.warn('[Usage limits] Claude Code did not report them:', error instanceof Error ? error.message : error);
          return null;
        }) };
      }
      return latest.windows;
    },
  };
}

/** Used by the provider routes to answer the chat composer's usage limits indicator. */
export const providerUsageLimitsService = createProviderUsageLimitsService();
