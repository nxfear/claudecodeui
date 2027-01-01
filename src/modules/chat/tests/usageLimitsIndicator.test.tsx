import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import '@/modules/i18n';
import UsageLimitsIndicator from '@/modules/chat/composer/UsageLimitsIndicator';

/** What the server answers; each test sets it. Only the endpoint is replaced. */
const { usageLimits } = vi.hoisted(() => ({ usageLimits: vi.fn() }));
vi.mock('@/shared/api', async (importOriginal) => {
  const original = await importOriginal<{ api: { providers: object } }>();
  return { ...original, api: { ...original.api, providers: { ...original.api.providers, usageLimits } } };
});

const answer = (fiveHour: number, sevenDay: number) => new Response(JSON.stringify({
  success: true,
  data: {
    windows: [
      { kind: 'fiveHour', model: null, usedPercent: fiveHour, resetsAt: '2027-01-01T19:00:00Z' },
      { kind: 'sevenDay', model: null, usedPercent: sevenDay, resetsAt: '2027-01-06T12:00:00Z' },
      { kind: 'model', model: 'Fable', usedPercent: 3, resetsAt: '2027-01-06T12:00:00Z' },
    ],
  },
}));
const indicator = () => screen.queryByRole('button', { name: /^Usage limits/ });
/** Lets the request the indicator has made, if any, be answered and shown. */
const settle = () => act(() => new Promise<void>((resolve) => { setTimeout(resolve, 0); }));

beforeEach(() => {
  usageLimits.mockReset();
});

it('shows how much of the session and the week is used, and every limit with its reset on click', async () => {
  usageLimits.mockResolvedValue(answer(52, 24));
  render(<UsageLimitsIndicator provider="claude" isLoading={false} />);
  await settle();

  expect(indicator()?.textContent).toBe('5h 52% · week 24%');

  fireEvent.click(indicator()!);
  const details = screen.getByRole('dialog', { name: 'Usage limits' });
  expect(details.textContent).toContain('5-hour session');
  expect(details.textContent).toContain('52% used');
  expect(details.textContent).toContain('Week, Fable');
  expect(details.textContent).toContain('3% used');
  expect(details.textContent?.match(/Resets \S+/g)).toHaveLength(3);
});

it('shows nothing where there are no limits, and when they cannot be read', async () => {
  usageLimits.mockResolvedValue(new Response(JSON.stringify({ success: true, data: { windows: null } })));
  const withoutPlan = render(<UsageLimitsIndicator provider="claude" isLoading={false} />);
  await settle();
  expect(indicator()).toBeNull();
  withoutPlan.unmount();

  // The limits of the agent before must not stay on screen for the next one.
  usageLimits.mockResolvedValueOnce(answer(52, 24));
  const view = render(<UsageLimitsIndicator provider="claude" isLoading={false} />);
  await settle();
  expect(indicator()).not.toBeNull();
  usageLimits.mockRejectedValueOnce(new Error('offline'));
  view.rerender(<UsageLimitsIndicator provider="codex" isLoading={false} />);
  await settle();
  expect(indicator()).toBeNull();
});

it('asks again once a reply is finished', async () => {
  usageLimits.mockResolvedValueOnce(answer(52, 24)).mockResolvedValueOnce(answer(61, 26));
  const view = render(<UsageLimitsIndicator provider="claude" isLoading={false} />);
  await settle();

  view.rerender(<UsageLimitsIndicator provider="claude" isLoading />);
  await settle();
  expect(indicator()?.textContent).toBe('5h 52% · week 24%');

  view.rerender(<UsageLimitsIndicator provider="claude" isLoading={false} />);
  await settle();
  expect(indicator()?.textContent).toBe('5h 61% · week 26%');
});

it.each([
  [74, 24, 'normal'],
  [75, 24, 'warning'],
  [20, 89, 'warning'],
  [20, 90, 'critical'],
])('marks %i%% of the session and %i%% of the week as %s', async (fiveHour, sevenDay, level) => {
  usageLimits.mockResolvedValue(answer(fiveHour, sevenDay));
  render(<UsageLimitsIndicator provider="claude" isLoading={false} />);
  await settle();

  expect(indicator()?.dataset.level).toBe(level);
});
