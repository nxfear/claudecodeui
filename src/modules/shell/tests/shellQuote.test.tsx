import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import type { MutableRefObject } from 'react';
import type { FitAddon } from '@xterm/addon-fit';
import type { Terminal } from '@xterm/xterm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import '@/modules/i18n';
import { useShellQuote } from '@/modules/shell/hooks/useShellQuote';
import { useShellTerminal } from '@/modules/shell/hooks/useShellTerminal';
import { buildTerminalQuote } from '@/modules/shell/utils/terminalQuote';
import type { Project, TerminalQuoteAction } from '@/shared/types';

/**
 * Quoting from the Shell. The terminal is the real xterm, so what the socket
 * is sent is what the agent would read, and the sequences written to it are
 * the ones Claude Code writes.
 */

vi.mock('@/shared/context/ThemeContext', () => ({ useTheme: () => ({ isDarkMode: true }) }));
// No GPU in the test environment; the hook falls back the same way in a browser without one.
vi.mock('@xterm/addon-webgl', () => ({
  WebglAddon: class {
    constructor() {
      throw new Error('WebGL is not available');
    }
  },
}));

const BRACKETED_PASTE_ON = '\x1b[?2004h';
const MOUSE_TRACKING_ON = '\x1b[?1000h\x1b[?1002h\x1b[?1003h\x1b[?1006h';
const PROJECT = { projectId: 'p1', displayName: 'repo', fullPath: '/repo', path: '/repo' } as Project;
const closeSocket = () => {};

const clipboardWrite = (text: string) => {
  const bytes = String.fromCharCode(...new TextEncoder().encode(text));
  return `\x1b]52;c;${btoa(bytes)}\x07`;
};

let terminalRef: MutableRefObject<Terminal | null>;
let sent: string[];

function TestShell({ enabled = true }: { enabled?: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const touchQuoteRef = useRef<TerminalQuoteAction | null>(null);
  const wsRef = useRef<WebSocket | null>({
    readyState: WebSocket.OPEN,
    send: (payload: string) => {
      const message = JSON.parse(payload) as { type: string; data: string };
      if (message.type === 'input') sent.push(message.data);
    },
  } as unknown as WebSocket);
  const { isInitialized } = useShellTerminal({
    terminalContainerRef: containerRef, terminalRef, fitAddonRef, wsRef, selectedProject: PROJECT,
    minimal: false, isRestarting: false, closeSocket, touchQuoteRef,
  });
  const button = useShellQuote({
    enabled, isInitialized, terminalContainerRef: containerRef, terminalRef, touchQuoteRef,
  });
  return <><div ref={containerRef} data-testid="terminal" />{button}</>;
}

const write = (data: string) => act(() => new Promise<void>((resolve) => {
  terminalRef.current!.write(data, resolve);
}));
const quoteButton = () => screen.queryByRole('button', { name: 'Quote in reply' });
const press = () => fireEvent.mouseDown(screen.getByTestId('terminal'), { button: 0 });
const release = () => fireEvent.mouseUp(window, { button: 0, clientX: 300, clientY: 200 });

beforeEach(() => {
  terminalRef = { current: null };
  sent = [];
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { writeText: vi.fn(async () => {}) },
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 0 });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the quote button', () => {
  it('quotes what Claude Code copied when its own selection was released, as one unsent paste', async () => {
    render(<TestShell />);
    await write(BRACKETED_PASTE_ON + MOUSE_TRACKING_ON);

    press();
    release();
    await write(clipboardWrite('\n● Привет\n  second line'));
    sent.length = 0;
    fireEvent.click(quoteButton()!);

    expect(sent).toEqual(['\x1b[200~> Привет\r> second line\r\r\x1b[201~']);
    expect(quoteButton()).toBeNull();
    // The clipboard still gets the text as it was copied.
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('\n● Привет\n  second line');
  });

  it('quotes the terminal\'s own selection where the program leaves the mouse alone', async () => {
    render(<TestShell />);
    await write(`${BRACKETED_PASTE_ON}hello world`);

    press();
    act(() => terminalRef.current!.select(0, 0, 5));
    release();
    fireEvent.click(await screen.findByRole('button', { name: 'Quote in reply' }));

    expect(sent).toEqual(['\x1b[200~> hello\r\r\x1b[201~']);
    expect(terminalRef.current!.hasSelection()).toBe(false);
  });

  it('is not offered for a clipboard write that no selection was behind', async () => {
    render(<TestShell />);
    await write(BRACKETED_PASTE_ON + MOUSE_TRACKING_ON + clipboardWrite('copied by a command'));

    expect(quoteButton()).toBeNull();
  });

  it('is not offered when a pasted line break would be an Enter', async () => {
    render(<TestShell />);
    await write(MOUSE_TRACKING_ON);

    press();
    release();
    await write(clipboardWrite('some text'));

    expect(quoteButton()).toBeNull();
  });

  it('is not offered in a plain shell', async () => {
    render(<TestShell enabled={false} />);
    await write(BRACKETED_PASTE_ON + MOUSE_TRACKING_ON);

    press();
    release();
    await write(clipboardWrite('some text'));

    expect(quoteButton()).toBeNull();
  });

  it('goes away when the user types or presses elsewhere in the terminal', async () => {
    render(<TestShell />);
    await write(BRACKETED_PASTE_ON + MOUSE_TRACKING_ON);
    const select = async () => {
      press();
      release();
      await write(clipboardWrite('some text'));
      expect(quoteButton()).not.toBeNull();
    };

    await select();
    fireEvent.keyDown(window, { key: 'a' });
    expect(quoteButton()).toBeNull();

    await select();
    press();
    expect(quoteButton()).toBeNull();
  });
});

it('what is typed after Claude Code copies a selection still goes to the terminal without clipboard access', async () => {
  // A page served over plain HTTP has no navigator.clipboard.
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  render(<TestShell />);
  await write(BRACKETED_PASTE_ON + MOUSE_TRACKING_ON);
  act(() => terminalRef.current!.focus());

  press();
  release();
  await write(clipboardWrite('some text'));

  expect(document.activeElement).toBe(terminalRef.current!.textarea);
});

it('the touch selection menu quotes too, and only while the prompt can take a quote', async () => {
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 1 });
  const { container } = render(<TestShell />);
  await write('hello world');
  const menu = container.querySelector<HTMLElement>('.shell-mobile-selection-menu')!;
  const selectAll = screen.getByText('Select All');
  const tap = (element: HTMLElement) => {
    fireEvent.touchStart(element);
    fireEvent.touchEnd(element);
  };

  tap(selectAll);
  expect(menu.style.display).toBe('flex');
  expect(screen.getByText('Quote in reply').style.display).toBe('none');

  await write(BRACKETED_PASTE_ON);
  tap(selectAll);
  expect(screen.getByText('Quote in reply').style.display).toBe('');
  tap(screen.getByText('Quote in reply'));

  expect(sent).toEqual(['\x1b[200~> hello world\r\r\x1b[201~']);
  expect(menu.style.display).toBe('none');
});

describe('buildTerminalQuote', () => {
  it.each([
    ['drops the gutter and keeps the indentation of code', '  if (a) {\n    b();\n  }', '> if (a) {\n>   b();\n> }\n\n'],
    ['keeps that indentation when the selection starts mid-line', 'if (a) {\n      b();\n  }', '> if (a) {\n>     b();\n> }\n\n'],
    ['drops the reply marker and keeps paragraphs apart', '● One   \n\n  Two\n\n', '> One\n>\n> Two\n\n'],
    ['drops what could end the paste early', 'a\x1b[201~\x03b', '> a[201~b\n\n'],
    ['has nothing to quote in blank space', ' \n   \n', ''],
  ])('%s', (_name, selected, expected) => {
    expect(buildTerminalQuote(selected)).toBe(expected);
  });
});
