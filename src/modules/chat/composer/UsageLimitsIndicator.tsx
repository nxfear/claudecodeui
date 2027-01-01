import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { ComposerMenuHeading, ComposerMenuSurface } from '@/modules/chat/composer/ComposerMenuPrimitives';
import { useComposerMenuAnchor } from '@/modules/chat/hooks/useComposerMenuAnchor';
import { api, readApiJson } from '@/shared/api';
import { cn } from '@/shared/utils';

/** One limit of the account's plan, as the server reports it. */
type UsageLimitWindow = {
  kind: 'fiveHour' | 'sevenDay' | 'model';
  /** The model a weekly limit of its own applies to; null for a limit on all models. */
  model: string | null;
  usedPercent: number;
  resetsAt: string | null;
};

type UsageLimitsIndicatorProps = {
  provider: string;
  /** Whether a reply is being written. */
  isLoading: boolean;
};

/** From how much use a limit is marked: where Claude's own usage meter does it. */
const WARNING_PERCENT = 75;
const CRITICAL_PERCENT = 90;

type LimitLevel = 'normal' | 'warning' | 'critical';

const LEVEL_CLASS: Record<LimitLevel, string> = {
  normal: '',
  warning: 'text-amber-600 dark:text-amber-400',
  critical: 'text-red-600 dark:text-red-400',
};

const levelOf = (usedPercent: number): LimitLevel => {
  if (usedPercent >= CRITICAL_PERCENT) {
    return 'critical';
  }
  return usedPercent >= WARNING_PERCENT ? 'warning' : 'normal';
};

/** A time of day is enough for the five-hour session; the others reset on another day. */
const formatReset = (window: UsageLimitWindow, language: string): string | null => {
  const resetsAt = window.resetsAt ? new Date(window.resetsAt) : null;
  if (!resetsAt || Number.isNaN(resetsAt.getTime())) {
    return null;
  }
  return resetsAt.toLocaleString(language, {
    ...(window.kind === 'fiveHour' ? {} : { day: 'numeric', month: 'short' }),
    hour: '2-digit',
    minute: '2-digit',
  });
};

/**
 * Rendered by chat's ChatComposer beside the token count: how much of the
 * plan's limits is used, with every limit and its reset on click.
 */
export default function UsageLimitsIndicator({ provider, isLoading }: UsageLimitsIndicatorProps) {
  const { t, i18n } = useTranslation('chat');
  // The limits last reported, or null while there are none to show.
  const [windows, setWindows] = useState<UsageLimitWindow[] | null>(null);
  // Whether the list of every limit is open above the button.
  const [isOpen, setIsOpen] = useState(false);
  const close = useCallback(() => setIsOpen(false), []);
  const { triggerRef, menuRef, anchor, updateAnchor } = useComposerMenuAnchor(isOpen, close);

  // How many replies have finished here; each one may have used more of the limits.
  const [finishedReplies, setFinishedReplies] = useState(0);
  // The previous `isLoading`, kept to notice the moment a reply finishes.
  const [wasLoading, setWasLoading] = useState(isLoading);
  if (wasLoading !== isLoading) {
    setWasLoading(isLoading);
    if (!isLoading) {
      setFinishedReplies((count) => count + 1);
    }
  }

  useEffect(() => {
    let isCurrent = true;
    api.providers.usageLimits(provider)
      .then((response) => readApiJson<{ data: { windows: UsageLimitWindow[] | null } }>(response))
      .then(({ data }) => data.windows)
      // Without an answer there is nothing to show, and nothing the user could do.
      .catch(() => null)
      .then((reported) => {
        if (isCurrent) {
          setWindows(reported);
        }
      });
    // An answer for the agent before must not replace the one for this agent.
    return () => { isCurrent = false; };
  }, [provider, finishedReplies]);

  if (!windows) {
    return null;
  }

  // A model's own limit is in the list only: this chat may not be on that model.
  const shared = windows.filter((window) => window.kind !== 'model');
  const level = levelOf(Math.max(0, ...shared.map((window) => window.usedPercent)));
  const summary = shared
    .map((window) => `${t(`planLimits.${window.kind}Short`)} ${Math.round(window.usedPercent)}%`);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          updateAnchor();
          setIsOpen((current) => !current);
        }}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={`${t('planLimits.title')}: ${summary.join(', ')}`}
        title={t('planLimits.title')}
        data-level={level}
        className="inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-lg border border-border/70 bg-background/70 px-2 text-xs text-muted-foreground shadow-sm transition-colors hover:border-primary/25 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:px-2.5"
      >
        {summary.map((text, index) => (
          // A phone has room for the first one only; the rest are in the list.
          <span key={shared[index].kind} className={cn(index > 0 && 'hidden whitespace-pre sm:inline')}>
            {index > 0 && ' · '}
            <span className={LEVEL_CLASS[levelOf(shared[index].usedPercent)]}>{text}</span>
          </span>
        ))}
      </button>

      {isOpen && anchor && createPortal(
        <ComposerMenuSurface anchor={anchor} menuRef={menuRef} ariaLabel={t('planLimits.title')} role="dialog">
          <ComposerMenuHeading>{t('planLimits.title')}</ComposerMenuHeading>
          {windows.map((window) => {
            const reset = formatReset(window, i18n.language);
            return (
              <div key={`${window.kind}:${window.model}`} className="px-2.5 py-1.5 text-sm">
                <p>{t(`planLimits.${window.kind}`, { model: window.model })}</p>
                <p className="text-xs text-muted-foreground">
                  <span className={LEVEL_CLASS[levelOf(window.usedPercent)]}>
                    {t('planLimits.used', { percent: Math.round(window.usedPercent) })}
                  </span>
                  {reset && ` · ${t('planLimits.resets', { time: reset })}`}
                </p>
              </div>
            );
          })}
        </ComposerMenuSurface>,
        document.body,
      )}
    </>
  );
}
