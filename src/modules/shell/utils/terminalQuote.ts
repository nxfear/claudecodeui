/** The columns Claude Code leaves empty to the left of what it says. */
const REPLY_GUTTER_COLUMNS = 2;

/** The dot Claude Code draws in that gutter, on the first line of a reply. */
const REPLY_MARKER = /^\s*[●⏺]\s+/;

/**
 * Everything a terminal could act on instead of showing, tabs and line breaks
 * excepted. Selected text can come from the program in the terminal, and an
 * escape sequence in it could end the paste early and have the rest typed.
 */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

const indentOf = (line: string): number => line.length - line.trimStart().length;

/**
 * Turns text selected in the terminal into a `>` quote to paste into the
 * agent's prompt, with room under it for the answer. Returns an empty string
 * when there is nothing but blank space to quote.
 *
 * What is selected on a terminal's screen carries the screen's layout with it:
 * the gutter, the reply marker and blank edges are not part of what was said.
 */
export function buildTerminalQuote(selectedText: string): string {
  const lines = selectedText
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARACTERS, '')
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.trimEnd());
  while (lines.length > 0 && !lines[0]) lines.shift();
  while (lines.length > 0 && !lines[lines.length - 1]) lines.pop();
  if (lines.length === 0) {
    return '';
  }

  lines[0] = lines[0].replace(REPLY_MARKER, '');
  const firstIndent = indentOf(lines[0]);
  const restIndent = Math.min(...lines.slice(1).filter(Boolean).map(indentOf));
  // A selection that starts in the middle of a line, or at the marker, has no
  // gutter on its first line while the lines under it still have theirs.
  const gutter = firstIndent === 0
    ? Math.min(restIndent, REPLY_GUTTER_COLUMNS)
    : Math.min(firstIndent, restIndent);

  const quoted = lines.map((line, index) => {
    const text = index === 0 && firstIndent === 0 ? line : line.slice(gutter);
    return text ? `> ${text}` : '>';
  });
  return `${quoted.join('\n')}\n\n`;
}

/**
 * The text a program puts on the clipboard with an OSC 52 sequence, given what
 * follows `52;`. Null for a request to read the clipboard and for anything
 * that is not such a write.
 */
export function readClipboardWrite(sequence: string): string | null {
  const separator = sequence.indexOf(';');
  const payload = sequence.slice(separator + 1);
  if (separator === -1 || !payload || payload === '?') {
    return null;
  }
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(payload), (char) => char.charCodeAt(0)));
  } catch {
    return null;
  }
}
