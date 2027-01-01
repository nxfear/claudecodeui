import os from 'node:os';

import type { query, Query, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

import { resolveClaudeCodeExecutablePath } from '@/shared/claude-cli-path.js';

type IdleClaudeQuestion<T> = {
  startQuery: typeof query;
  ask: (cli: Query) => Promise<T>;
  /** How long the CLI may take to answer before the attempt counts as failed. */
  timeoutMs: number;
  timeoutMessage: string;
};

/**
 * Asks the Claude Code CLI something about the account it runs as, and ends it.
 * Used by the Claude model catalog for the models on offer and by the usage
 * limits service for the plan's limits.
 *
 * The prompt stream never yields, so no turn runs and nothing is sent to the
 * model. `persistSession: false` keeps the CLI from writing a transcript, which
 * the session list would otherwise show as a stray chat. No settings files are
 * read and no MCP servers are started: hooks and servers must not run for a
 * lookup. The CLI still sees the server's environment, so overrides set there
 * apply.
 */
export async function askIdleClaude<T>({ startQuery, ask, timeoutMs, timeoutMessage }: IdleClaudeQuestion<T>): Promise<T> {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  // Ends without a message once released, which also closes the CLI's stdin.
  const prompt: AsyncIterable<SDKUserMessage> = {
    [Symbol.asyncIterator]: () => ({
      next: () => held.then((): IteratorResult<SDKUserMessage> => ({ done: true, value: undefined })),
    }),
  };
  const abortController = new AbortController();
  const executablePath = resolveClaudeCodeExecutablePath(process.env.CLAUDE_CLI_PATH);
  const cli = startQuery({
    prompt,
    options: {
      abortController,
      cwd: os.homedir(),
      persistSession: false,
      settingSources: [],
      strictMcpConfig: true,
      ...(executablePath ? { pathToClaudeCodeExecutable: executablePath } : {}),
    },
  });

  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
  });
  try {
    return await Promise.race([ask(cli), timedOut]);
  } finally {
    clearTimeout(timer);
    release();
    abortController.abort();
    cli.close();
  }
}
