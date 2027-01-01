import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import type { MutableRefObject, RefObject } from 'react';
import type { Terminal } from '@xterm/xterm';
import { TextQuoteIcon } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import type { TerminalQuoteAction } from '@/shared/types';
import { buildTerminalQuote, readClipboardWrite } from '@/modules/shell/utils/terminalQuote';

/**
 * How long after the mouse is released a clipboard write still counts as the
 * program copying what was just selected. It has to cover the round trip to
 * the server the program runs on.
 */
const PROGRAM_COPY_WINDOW_MS = 2000;

/** The gap between the pointer and the button. */
const BUTTON_GAP_PX = 12;

/** The room the button needs above the pointer, and on either side of its centre. */
const BUTTON_CLEARANCE_PX = 48;
const BUTTON_HALF_WIDTH_PX = 100;

type UseShellQuoteOptions = {
  /** True only while a connected agent is in the terminal: a quote means nothing to a plain shell. */
  enabled: boolean;
  isInitialized: boolean;
  terminalContainerRef: RefObject<HTMLDivElement>;
  terminalRef: MutableRefObject<Terminal | null>;
  /** Filled in here for the touch selection menu, which has its own place for the action. */
  touchQuoteRef: MutableRefObject<TerminalQuoteAction | null>;
};

type Offer = { text: string; x: number; y: number };

// Without bracketed paste every line break in a quote would be an Enter.
const canTakeQuote = (terminal: Terminal | null): terminal is Terminal => (
  terminal?.modes.bracketedPasteMode === true
);

/**
 * Offers to quote text selected in the terminal, and pastes the quote into the
 * agent's prompt without sending it.
 *
 * A selection is made in one of two ways. Where the program leaves the mouse
 * alone, or with Shift held, it is the terminal's own. Claude Code takes the
 * mouse and draws the selection itself; the terminal only hears of it when
 * Claude Code copies it on release, as an OSC 52 clipboard write.
 */
export function useShellQuote({
  enabled, isInitialized, terminalContainerRef, terminalRef, touchQuoteRef,
}: UseShellQuoteOptions) {
  const { t } = useTranslation('chat');
  const label = t('quote.reply');
  // The selected text the button acts on and where the mouse was released, or
  // null while no button is shown. Kept because a selection drawn by the
  // program cannot be read back later.
  const [offer, setOffer] = useState<Offer | null>(null);

  const quote = useCallback((text: string) => {
    setOffer(null);
    const terminal = terminalRef.current;
    const block = buildTerminalQuote(text);
    if (!block || !canTakeQuote(terminal)) {
      return;
    }
    terminal.clearSelection();
    terminal.paste(block);
    terminal.focus();
  }, [terminalRef]);

  useLayoutEffect(() => {
    touchQuoteRef.current = enabled
      ? { label, isAvailable: () => canTakeQuote(terminalRef.current), run: quote }
      : null;
    return () => { touchQuoteRef.current = null; };
  }, [enabled, label, quote, terminalRef, touchQuoteRef]);

  useEffect(() => {
    const container = terminalContainerRef.current;
    const terminal = terminalRef.current;
    if (!enabled || !isInitialized || !container || !terminal) {
      return undefined;
    }

    let isPressed = false;
    let hasNewSelection = false;
    let release: { x: number; y: number; at: number } | null = null;
    let releaseTimer: number | undefined;

    const show = (text: string) => {
      if (release && canTakeQuote(terminal) && buildTerminalQuote(text)) {
        setOffer({ text, x: release.x, y: release.y });
      }
    };
    const dismiss = () => {
      release = null;
      setOffer(null);
    };

    const handleMouseDown = (event: MouseEvent) => {
      dismiss();
      isPressed = event.button === 0;
      hasNewSelection = false;
    };
    // On the window: a selection is often dragged past the terminal's edge.
    const handleMouseUp = (event: MouseEvent) => {
      if (!isPressed) {
        return;
      }
      isPressed = false;
      release = { x: event.clientX, y: event.clientY, at: Date.now() };
      // After the terminal has applied the release to its own selection.
      window.clearTimeout(releaseTimer);
      releaseTimer = window.setTimeout(() => {
        if (hasNewSelection && terminal.hasSelection()) {
          show(terminal.getSelection());
        }
      }, 0);
    };

    const selectionSubscription = terminal.onSelectionChange(() => { hasNewSelection = true; });
    const clipboardSubscription = terminal.parser.registerOscHandler(52, (sequence) => {
      const text = readClipboardWrite(sequence);
      if (
        text && release && terminal.modes.mouseTrackingMode !== 'none'
        && Date.now() - release.at <= PROGRAM_COPY_WINDOW_MS
      ) {
        show(text);
      }
      // Not handled: the clipboard addon still has to do the copying.
      return false;
    });

    container.addEventListener('mousedown', handleMouseDown, true);
    // The text moves from under the button, or the user has moved on.
    container.addEventListener('wheel', dismiss, { capture: true, passive: true });
    window.addEventListener('mouseup', handleMouseUp, true);
    window.addEventListener('keydown', dismiss, true);
    window.addEventListener('resize', dismiss);
    return () => {
      window.clearTimeout(releaseTimer);
      selectionSubscription.dispose();
      clipboardSubscription.dispose();
      container.removeEventListener('mousedown', handleMouseDown, true);
      container.removeEventListener('wheel', dismiss, true);
      window.removeEventListener('mouseup', handleMouseUp, true);
      window.removeEventListener('keydown', dismiss, true);
      window.removeEventListener('resize', dismiss);
      setOffer(null);
    };
  }, [enabled, isInitialized, terminalContainerRef, terminalRef]);

  if (!offer) {
    return null;
  }

  const isBelow = offer.y < BUTTON_CLEARANCE_PX;
  const left = Math.max(BUTTON_HALF_WIDTH_PX, Math.min(offer.x, window.innerWidth - BUTTON_HALF_WIDTH_PX));
  return createPortal(
    <button
      type="button"
      // Keeps the focus, and with it the selection, in the terminal.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => quote(offer.text)}
      className="fixed z-50 inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-border bg-popover px-3 py-1.5 text-sm text-popover-foreground shadow-lg hover:bg-accent"
      style={{
        left,
        top: isBelow ? offer.y + BUTTON_GAP_PX : offer.y - BUTTON_GAP_PX,
        transform: `translate(-50%, ${isBelow ? '0' : '-100%'})`,
      }}
    >
      <TextQuoteIcon className="h-4 w-4" aria-hidden="true" />
      {label}
    </button>,
    document.body,
  );
}
