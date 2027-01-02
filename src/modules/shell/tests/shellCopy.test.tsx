import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import type { MutableRefObject } from 'react';
import type { FitAddon } from '@xterm/addon-fit';
import type { Terminal } from '@xterm/xterm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useShellTerminal } from '@/modules/shell/hooks/useShellTerminal';
import type { Project } from '@/shared/types';

/**
 * Cmd+C in the Shell, with the real xterm. The clipboard here behaves like a
 * browser's that only lets a page write to it while the user presses a key.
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

const MOUSE_TRACKING_ON = '\x1b[?1000h\x1b[?1002h\x1b[?1003h\x1b[?1006h';
const PROJECT = { projectId: 'p1', displayName: 'repo', fullPath: '/repo', path: '/repo' } as Project;
const closeSocket = () => {};

let terminalRef: MutableRefObject<Terminal | null>;
let isKeyPressed: boolean;
let clipboard: string;

function TestShell() {
  const containerRef = useRef<HTMLDivElement>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  useShellTerminal({
    terminalContainerRef: containerRef, terminalRef, fitAddonRef, wsRef, selectedProject: PROJECT,
    minimal: false, isRestarting: false, closeSocket,
  });
  return <div ref={containerRef} data-testid="terminal" />;
}

const write = (data: string) => act(() => new Promise<void>((resolve) => {
  terminalRef.current!.write(data, resolve);
}));
const pressKey = async (key: string, keyCode: number, modifiers = {}) => {
  isKeyPressed = true;
  fireEvent.keyDown(terminalRef.current!.textarea!, { key, keyCode, ...modifiers });
  isKeyPressed = false;
  await act(async () => {});
};
const pressCommandC = async () => {
  await pressKey('Meta', 91, { metaKey: true });
  await pressKey('c', 67, { metaKey: true });
};
const click = () => {
  fireEvent.mouseDown(screen.getByTestId('terminal'), { button: 0 });
  fireEvent.mouseUp(window, { button: 0 });
};
/** What Claude Code does when the mouse selection it drew itself is released. */
const selectInProgram = async (text: string) => {
  click();
  await write(`\x1b]52;c;${btoa(text)}\x07`);
};

beforeEach(() => {
  terminalRef = { current: null };
  isKeyPressed = false;
  clipboard = 'copied earlier';
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        if (!isKeyPressed) throw new DOMException('No user gesture', 'NotAllowedError');
        clipboard = text;
      },
    },
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('Cmd+C copies what Claude Code selected when the browser refused the copy on release', async () => {
  render(<TestShell />);
  await write(MOUSE_TRACKING_ON);
  await selectInProgram('from Claude');
  expect(clipboard).toBe('copied earlier');

  await pressCommandC();

  expect(clipboard).toBe('from Claude');
});

it('Cmd+C copies the terminal\'s own selection after a mouse report has cleared it', async () => {
  render(<TestShell />);
  await write(`${MOUSE_TRACKING_ON}hello world`);
  act(() => terminalRef.current!.select(0, 0, 5));
  // With any-motion tracking xterm reports the next mouse move as user input.
  act(() => terminalRef.current!.input('\x1b[<35;3;3M', true));
  expect(terminalRef.current!.hasSelection()).toBe(false);

  await pressCommandC();

  expect(clipboard).toBe('hello');
});

it('Cmd+C leaves the clipboard alone once the user has clicked elsewhere or typed', async () => {
  render(<TestShell />);
  await write(MOUSE_TRACKING_ON);

  await selectInProgram('from Claude');
  click();
  await pressCommandC();
  expect(clipboard).toBe('copied earlier');

  await selectInProgram('from Claude');
  await pressKey('a', 65);
  await pressCommandC();
  expect(clipboard).toBe('copied earlier');
});

it('Ctrl+C still interrupts the program when the terminal itself has no selection', async () => {
  render(<TestShell />);
  await write(MOUSE_TRACKING_ON);
  await selectInProgram('from Claude');
  const sent: string[] = [];
  terminalRef.current!.onData((data) => sent.push(data));

  await pressKey('c', 67, { ctrlKey: true });

  expect(sent).toEqual(['\x03']);
  expect(clipboard).toBe('copied earlier');
});
