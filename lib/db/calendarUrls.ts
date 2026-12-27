import { inArray } from 'drizzle-orm';
import { db } from './index';
import { events } from './schema';
import type { ScrapedEvent } from '../scrapers/types';
import { getDateStringEastern } from '../utils/timezone';

// Before stable iCal IDs, both feeds used timestamps in their URL fragments.
// Keep existing rows (and favorites) attached to the original UID, never to
// another session that happens to share its start time.
export async function restoreCalendarUrls(scraped: ScrapedEvent[]) {
  const incoming = new Map(
    scraped
      .filter(
        (e) =>
          (e.source === 'UDHARMA' && e.sourceId.startsWith('udharma-gc-')) ||
          (e.source === 'ASHEVILLE_ON_BIKES' && e.sourceId.startsWith('aob-ical-'))
      )
      .map((e) => [e.sourceId, e])
  );
  if (!incoming.size) return;
  const stored = await db
    .select({ sourceId: events.sourceId, url: events.url, source: events.source })
    .from(events)
    .where(inArray(events.source, [...new Set([...incoming.values()].map((e) => e.source))]));
  for (const { sourceId, url, source } of stored) {
    const bikes = source === 'ASHEVILLE_ON_BIKES';
    if (bikes && sourceId.startsWith('aob-custom-')) continue;
    const exact = incoming.get(sourceId);
    if (exact) {
      exact.url = url;
      continue;
    }
    if (!/-\d{4}-\d{2}-\d{2}-\d{13}$/.test(url) && !/#\d{4}-\d{2}-\d{2}-\d{13}$/.test(url))
      continue;
    const match = sourceId.match(
      bikes ? /^aob-(.+)-(\d{13})$/ : /^udharma-gc-(.+?)(?:-(\d{13}))?$/
    );
    if (!match) continue;
    const base = (bikes ? 'aob-ical-' : 'udharma-gc-') + match[1].replace(/@google\.com$/, '');
    // A bike one-off also used a timestamp, unlike an Urban Dharma one-off.
    const single = incoming.get(base);
    if (single) {
      single.url = url;
      continue;
    }
    if (!match[2]) continue;
    const instant = new Date(Number(match[2]));
    const timed = incoming.get(base + '-' + getDateStringEastern(instant));
    if (timed && !timed.timeUnknown) {
      timed.url = url;
      continue;
    }
    // Legacy date-only series were expanded on UTC hosts. Bikes then
    // rounded the previous Eastern date back to its local midnight.
    if (bikes) instant.setUTCDate(instant.getUTCDate() + 1);
    const allDay = incoming.get(base + '-' + instant.toISOString().slice(0, 10));
    if (allDay?.timeUnknown) allDay.url = url;
  }
}
