/** Keep each HTTP request bounded without limiting the user's selection. */
export async function uploadBatches<T>(
  items: T[], limit: number,
  send: (batch: T[], offset: number) => Promise<void>,
) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Invalid upload limit');
  for (let i = 0; i < items.length; i += limit) {
    await send(items.slice(i, i + limit), i);
  }
}

// Never turn arbitrary filenames or terminal control characters into PTY input.
export function attachmentPaths(records: unknown, count: number): string[] {
  if (!Array.isArray(records) || records.length !== count) throw new Error('Неполный ответ сервера');
  return records.map(record => {
    const path = record?.path;
    if (typeof path !== 'string' || !/^\/(?:[a-zA-Z0-9._-]+\/)*\.cloudcli\/assets\/[a-zA-Z0-9._-]+$/.test(path)
      || path.split('/').some(part => part === '..' || part === '.')) {
      throw new Error('Недопустимый путь вложения');
    }
    return path;
  });
}
