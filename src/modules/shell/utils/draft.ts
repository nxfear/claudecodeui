// Per-tab identity survives a reload. Only an explicit New Session rotates it.
const fallback = new Map<string, string>();
export function shellDraft(project: string, fresh = false): string {
  const key = 'cloudcli:terminal:' + project;
  let id = fallback.get(key);
  try { id ??= sessionStorage.getItem(key) ?? undefined; } catch { /* private storage */ }
  if (fresh || !id) id = crypto.randomUUID();
  fallback.set(key, id);
  try { sessionStorage.setItem(key, id); } catch { /* use memory */ }
  return id;
}
