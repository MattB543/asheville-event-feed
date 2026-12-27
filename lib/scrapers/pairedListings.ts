/** Use either feed when the other fails. Empty listings only count as a
 * successful scrape if both requests succeeded. Some venues enrich the first
 * feed in place while reading the second, so preserve the order there. */
export async function pairedListings<T>(
  primary: Promise<T[]>,
  secondary: Promise<T[]> | ((rows: T[]) => Promise<T[]>)
): Promise<[T[], T[]]> {
  const next =
    typeof secondary === 'function' ? primary.then(secondary, () => secondary([])) : secondary;
  const [a, b] = await Promise.allSettled([primary, next]);
  const first = a.status === 'fulfilled' ? a.value : [];
  const second = b.status === 'fulfilled' ? b.value : [];
  if (!first.length && !second.length) {
    if (a.status === 'rejected') throw a.reason;
    if (b.status === 'rejected') throw b.reason;
  }
  return [first, second];
}
