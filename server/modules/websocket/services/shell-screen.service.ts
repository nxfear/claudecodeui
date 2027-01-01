import serializeAddon from '@xterm/addon-serialize';
import headless from '@xterm/headless';

// Lines kept above the screen for a client that comes back. Writing them out
// holds up the whole server: about 50 ms per thousand lines on a busy machine.
const SCROLLBACK_LINES = 2000;

// Modes a program sets that the serializer leaves out: the cursor's visibility
// and how mouse positions are encoded. Without the encoding a program that asked
// for SGR coordinates would read a click as typed text.
const UNSERIALIZED_MODES = new Map([
  [25, true],
  [1005, false],
  [1006, false],
  [1015, false],
  [1016, false],
]);

export type ShellScreen = {
  write: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  /**
   * Hands `receive` the output that draws this screen in an empty terminal of
   * the same size. Everything written before the call is in it and nothing
   * written after. Called back at once unless output is still being parsed.
   */
  snapshot: (receive: (output: string) => void) => void;
};

/**
 * Used by this module's shell service to keep what a pty's terminal shows while
 * clients come and go. Programs such as Claude Code draw their screen once and
 * then only send the characters that change, so any cut-off log of their output
 * draws fragments; the screen itself stays complete however long they run.
 */
export function createShellScreen(cols: number, rows: number): ShellScreen {
  const terminal = new headless.Terminal({
    cols,
    rows,
    scrollback: SCROLLBACK_LINES,
    allowProposedApi: true,
    // As in the browser's terminal.
    convertEol: true,
  });
  const serializer = new serializeAddon.SerializeAddon();
  terminal.loadAddon(serializer as unknown as Parameters<typeof terminal.loadAddon>[0]);

  const modes = new Map(UNSERIALIZED_MODES);
  for (const [final, enabled] of [['h', true], ['l', false]] as const) {
    terminal.parser.registerCsiHandler({ prefix: '?', final }, (params) => {
      for (const mode of params.flat()) {
        if (modes.has(mode)) modes.set(mode, enabled);
      }
      // The terminal still has to apply the sequence itself.
      return false;
    });
  }

  // The terminal parses asynchronously; counts the writes it has not finished.
  let unparsedWrites = 0;
  const afterEarlierWrites = (run: () => void) => {
    if (unparsedWrites === 0) {
      run();
      return;
    }
    terminal.write('', run);
  };

  return {
    write(data) {
      unparsedWrites += 1;
      terminal.write(data, () => { unparsedWrites -= 1; });
    },
    resize(nextCols, nextRows) {
      afterEarlierWrites(() => terminal.resize(nextCols, nextRows));
    },
    snapshot(receive) {
      afterEarlierWrites(() => {
        const changedModes = [...modes]
          .filter(([mode, enabled]) => enabled !== UNSERIALIZED_MODES.get(mode))
          .map(([mode, enabled]) => `\x1b[?${mode}${enabled ? 'h' : 'l'}`);
        receive(serializer.serialize() + changedModes.join(''));
      });
    },
  };
}
