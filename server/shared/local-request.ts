// Allow the SSH tunnel's browser host, including a different local port.
// Native clients without Origin still pass through the normal authentication.
export function localRequest(headers: { host?: string; origin?: string }): boolean {
  const { host, origin } = headers;
  if (!host || !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?$/.test(host)) return false;
  return origin === undefined || origin === 'http://' + host || origin === 'https://' + host;
}
