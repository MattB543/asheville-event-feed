import { eq } from 'drizzle-orm';
import { db } from './index';
import { events } from './schema';
import type { ScrapedEvent } from '../scrapers/types';
import { getDateStringEastern } from '../utils/timezone';

// The old event URL was just a timestamp. Look up its owner by calendar UID,
// never by feed position. A second event at the same instant keeps its own URL.
export async function restoreUrbanDharmaUrls(scraped: ScrapedEvent[]) {
  const calendar = scraped.filter(
    (e) => e.source === 'UDHARMA' && e.sourceId.startsWith('udharma-gc-')
  );
  if (!calendar.length) return;
  const stored = await db
    .select({ sourceId: events.sourceId, url: events.url })
    .from(events)
    .where(eq(events.source, 'UDHARMA'));
  const urls = new Map<string, string>();
  for (const { sourceId, url } of stored) {
    const match = sourceId.match(/^(udharma-gc-.+)@google\.com(?:-(\d{13}))?$/);
    if (!match || !/#\d{4}-\d{2}-\d{2}-\d{13}$/.test(url)) continue;
    const id = match[2]
      ? match[1] + '-' + getDateStringEastern(new Date(Number(match[2])))
      : match[1];
    urls.set(id, url);
  }
  for (const e of calendar) {
    const url = urls.get(e.sourceId);
    if (url) e.url = url;
  }
}
