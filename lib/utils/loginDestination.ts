/** Only a site-local path may be passed to the client router after sign-in. */
export function loginDestination(value?: string | null): string {
  const base = 'https://local.invalid';
  if (
    !value?.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\') ||
    /[\t\r\n]/.test(value)
  )
    return '/events';
  const target = new URL(value, base);
  if (target.origin !== base || target.pathname.startsWith('//')) return '/events';
  return target.pathname + target.search + target.hash;
}
