import assert from 'node:assert/strict';

import { act, renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { beforeEach, test, vi } from 'vitest';

import { SessionProtectionProvider, useProcessingSessions, useSessionProtectionActions } from '@/shared/context/SessionProtectionContext';
import { useSessionProtection } from '@/shared/hooks/useSessionProtection';

/**
 * A turn running in a terminal (the Shell tab's Claude) is shown in the chat as
 * busy, but the chat is not streaming it: its messages come from the transcript,
 * and only the running-sessions poll knows when it starts and ends.
 */

const { runningSessions } = vi.hoisted(() => ({ runningSessions: vi.fn() }));
vi.mock('@/shared/api', () => ({ api: { runningSessions } }));

const answer = (sessions: object[]) => ({ ok: true, json: async () => ({ data: { sessions } }) });
const inTerminal = { sessionId: 'session-1', canInterrupt: false, external: true, startedAt: Date.now() };

beforeEach(() => {
  runningSessions.mockReset();
});

test('a turn in a terminal is busy, but not a response the chat is streaming', () => {
  const { result } = renderHook(() => useSessionProtection());
  act(() => result.current.syncProcessingSessions([inTerminal]));
  assert.ok(result.current.processingSessions.has('session-1'));
  assert.equal(result.current.isSessionProcessing('session-1'), false);
});

test('a turn in a terminal ends with the first poll that no longer lists it, however short it was', () => {
  const { result } = renderHook(() => useSessionProtection());
  act(() => result.current.syncProcessingSessions([inTerminal]));
  act(() => result.current.syncProcessingSessions([]));
  assert.equal(result.current.processingSessions.size, 0);
});

test('the idle acknowledgement of a subscribe leaves a turn in a terminal alone', () => {
  const { result } = renderHook(() => useSessionProtection());
  act(() => result.current.syncProcessingSessions([inTerminal]));
  act(() => result.current.markSessionIdle('session-1', { ifStartedBefore: Date.now() + 1000 }));
  assert.ok(result.current.processingSessions.has('session-1'));
});

test('an older answer that arrives last does not bring an ended turn back', async () => {
  const waiting: Array<(value: unknown) => void> = [];
  runningSessions.mockImplementation(() => new Promise((resolve) => waiting.push(resolve)));
  const { result } = renderHook(
    () => ({ sessions: useProcessingSessions(), actions: useSessionProtectionActions() }),
    { wrapper: ({ children }: { children: React.ReactNode }) => React.createElement(SessionProtectionProvider, null, children) },
  );
  await waitFor(() => assert.equal(waiting.length, 1));
  let refreshed: Promise<void> | undefined;
  act(() => { refreshed = result.current.actions.refreshRunningSessions(); });

  await act(async () => { waiting[1](answer([])); await refreshed; });
  await act(async () => { waiting[0](answer([inTerminal])); });
  assert.equal(result.current.sessions.size, 0);
});
