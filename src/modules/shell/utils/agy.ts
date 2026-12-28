// Fixed commands only. Neither URLs nor authorization codes are command arguments.
export const AGY_LOGIN = 'agy login --no-browser';
export const AGY_RUN = "if agy login --status >/dev/null; then exec agy; else echo 'Сначала выполните вход Google'; exit 1; fi";

export function googleLoginUrl(raw: string): string {
  const clean = raw.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
  for (const match of clean.matchAll(/https:\/\/[^\s<>"'\x00-\x1f]+/g)) {
    try {
      const url = new URL(match[0]);
      if (url.username || url.password || url.port) continue;
      if (url.hostname === 'accounts.google.com' || url.hostname === 'antigravity.google' ||
          url.hostname.endsWith('.antigravity.google')) return match[0];
    } catch { /* wait for the full URL */ }
  }
  return '';
}
