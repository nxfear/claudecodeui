import assert from 'node:assert/strict';
import test from 'node:test';

import type { query, SDKControlGetUsageResponse } from '@anthropic-ai/claude-agent-sdk';

import { createProviderUsageLimitsService } from '@/modules/providers/services/provider-usage-limits.service.js';

/** What Claude Code answered for a Max account, cut down to the plan limits. */
const MAX_PLAN_USAGE = {
  subscription_type: 'max',
  rate_limits_available: true,
  rate_limits: {
    five_hour: { utilization: 52, resets_at: '2027-01-01T19:00:00+00:00' },
    seven_day: { utilization: 24, resets_at: '2027-01-06T12:00:00+00:00' },
    seven_day_opus: null,
    model_scoped: [{ display_name: 'Fable', utilization: 0, resets_at: '2027-01-06T12:00:00+00:00' }],
  },
} as unknown as SDKControlGetUsageResponse;

const MAX_PLAN_WINDOWS = [
  { kind: 'fiveHour', model: null, usedPercent: 52, resetsAt: '2027-01-01T19:00:00+00:00' },
  { kind: 'sevenDay', model: null, usedPercent: 24, resetsAt: '2027-01-06T12:00:00+00:00' },
  { kind: 'model', model: 'Fable', usedPercent: 0, resetsAt: '2027-01-06T12:00:00+00:00' },
];

/** Stands in for the Agent SDK's `query`: answers the usage request and records what the CLI was given. */
const fakeClaude = (answer: () => Promise<SDKControlGetUsageResponse>) => {
  const runs: Array<{ options: Parameters<typeof query>[0]['options']; messages: number; closed: boolean }> = [];
  const clock = { now: 0 };
  const startQuery = ((params: Parameters<typeof query>[0]) => {
    const run = { options: params.options, messages: 0, closed: false };
    runs.push(run);
    // Reads the prompt stream as the SDK does: a message in it would start a turn.
    void (async () => {
      for await (const _message of params.prompt) run.messages += 1;
    })();
    return {
      usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: answer,
      close: () => { run.closed = true; },
    };
  }) as unknown as typeof query;
  return { runs, clock, service: createProviderUsageLimitsService({ startQuery, now: () => clock.now }) };
};

test('the plan limits come from Claude Code, without a message to the model or a stray chat', async () => {
  const { runs, service } = fakeClaude(async () => MAX_PLAN_USAGE);

  assert.deepEqual(await service.getUsageLimits('claude'), MAX_PLAN_WINDOWS);

  assert.equal(runs.length, 1);
  assert.equal(runs[0].messages, 0);
  assert.equal(runs[0].options?.persistSession, false);
  assert.deepEqual(runs[0].options?.settingSources, []);
  assert.equal(runs[0].closed, true);
});

test('the limits are asked for at most once a minute, also when several chats ask at once', async () => {
  const { runs, clock, service } = fakeClaude(async () => MAX_PLAN_USAGE);

  await Promise.all([service.getUsageLimits('claude'), service.getUsageLimits('claude')]);
  clock.now = 59_000;
  await service.getUsageLimits('claude');
  assert.equal(runs.length, 1);

  clock.now = 61_000;
  await service.getUsageLimits('claude');
  assert.equal(runs.length, 2);
});

test('there are no limits to show when Claude Code fails or never answers', async (t) => {
  const log = t.mock.method(console, 'warn', () => {});
  const failing = fakeClaude(async () => { throw new Error('unknown control request'); });
  assert.equal(await failing.service.getUsageLimits('claude'), null);

  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hanging = fakeClaude(() => new Promise(() => {}));
  const pending = hanging.service.getUsageLimits('claude');
  t.mock.timers.tick(20_000);
  assert.equal(await pending, null);
  assert.equal(hanging.runs[0].closed, true);
  assert.equal(log.mock.callCount(), 2);
});

test('there are no limits for an account without a plan, or for another agent', async () => {
  const apiKey = fakeClaude(async () => ({
    ...MAX_PLAN_USAGE, subscription_type: null, rate_limits_available: false, rate_limits: null,
  }));
  assert.equal(await apiKey.service.getUsageLimits('claude'), null);

  const claude = fakeClaude(async () => MAX_PLAN_USAGE);
  assert.equal(await claude.service.getUsageLimits('codex'), null);
  assert.equal(claude.runs.length, 0);
});
