import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import extra from '@/data/new-years/2027.json';
import edits from '@/data/new-years/2027-feed.json';
import { parseAsEastern } from '@/lib/utils/timezone';
import type { HolidayEvent } from './events';
import { newYearGuide, type GuideEvent } from './newYear';

const from = '2026-12-27';
const eve = '2026-12-31';
const day = '2027-01-01';

const example: HolidayEvent = {
  id: 'eaa9b7b4-3bae-488b-acad-d243a6e095f7',
  title: 'The Avett Brothers',
  location: "Harrah's Cherokee Center - Asheville",
  startDate: parseAsEastern(eve, '20:00'),
  timeUnknown: false,
  organizer: null,
  tags: ['Live Music'],
  imageUrl: null,
  price: 'Unknown',
  aiSummary: null,
  url: 'https://example.org/show',
};

describe('New Year’s guide', () => {
  it('keeps the live event identity and correct Eastern date when a pick gets a display title', () => {
    const item = newYearGuide([example], from, day).find((e) => e.id === example.id);
    expect(item).toMatchObject({
      date: eve,
      timeLabel: '8:00 PM',
      dayLabel: 'Thu, Dec 31',
      town: 'Asheville',
      price: null,
      href: '/events/the-avett-brothers-2026-12-31-eaa9b7',
    });
    expect(item?.title).toContain('New Year');
  });

  it('keeps separate performances, hides duplicate announcements and honors an explicit admin addition', () => {
    const teaser = { ...example, id: '4523a618-462b-4008-85b5-c199ad1a9bb3' };
    expect(newYearGuide([teaser], from, day).some((e) => e.id === teaser.id)).toBe(false);
    expect(newYearGuide([teaser], from, day, [], [teaser.id]).some((e) => e.id === teaser.id)).toBe(
      true
    );
    const jan = newYearGuide([], day, day);
    expect(jan.filter((e) => e.venue.includes('SK8WAY')).map((e) => e.time)).toEqual([
      '13:00',
      '18:00',
    ]);
    expect(jan.every((e) => e.date === day)).toBe(true);
    expect(newYearGuide([], '2027-12-26', '2028-01-01')).toEqual([]);
  });

  it('lets new feed records and admin hides take precedence over supplemental listings', () => {
    const dinner = extra.find((e) => e.venue === 'Posana Downtown')!;
    const live = {
      ...example,
      id: 'a1234567-0000-0000-0000-000000000001',
      title: dinner.title,
      startDate: parseAsEastern(eve, '17:00'),
      location: dinner.venue + ', Asheville, NC',
      url: dinner.url,
    };
    const candidates = newYearGuide([live], eve, day).filter((e) => e.url === dinner.url);
    expect(candidates.map((e) => e.id)).toEqual([live.id]);
    expect(candidates[0]).toMatchObject({ pick: dinner.pick, art: 'posana', why: dinner.why });
    expect(newYearGuide([], eve, day, [live]).some((e) => e.url === dinner.url)).toBe(false);
  });

  it('keeps the featured six inside the 50 picks, with distinct illustrations and reasons', () => {
    const reviewed: (Partial<GuideEvent> & { exclude?: string })[] = [
      ...Object.values(edits),
      ...extra,
    ];
    const picks = reviewed.filter((row) => row.pick !== undefined);
    expect(picks.map((row) => row.pick).sort((a, b) => a! - b!)).toEqual(
      Array.from({ length: 50 }, (_, i) => i + 1)
    );
    expect(picks.every((row) => row.why?.trim())).toBe(true);
    const art = picks.flatMap((row) => (row.art ? [row.art] : []));
    expect(new Set(art).size).toBe(art.length);
    for (const file of art) expect(existsSync(`public/new-years/${file}.webp`)).toBe(true);
  });

  it('fills a missing Monday pick from Monday alternates without replacing hidden events', () => {
    const monday = '2026-12-28';
    const events = ['6f2f9c9b', 'd4d1ccb6', '70a2bc23', '085823ef', '6c251c50', '5da95030'].map(
      (prefix) => ({
        ...example,
        id: Object.keys(edits).find((key) => key.startsWith(prefix))!,
        startDate: parseAsEastern(monday, '18:00'),
      })
    );
    const picks = (rows: HolidayEvent[]) =>
      newYearGuide(rows, monday, day, [events[0]]).filter((row) => row.pick && row.date === monday);
    expect(picks(events.slice(1))).toHaveLength(5);
    expect(picks(events.slice(1)).filter((row) => row.reserve)).toHaveLength(1);
    expect(picks(events.slice(1)).some((row) => row.id === events[0].id)).toBe(false);
    expect(picks(events.slice(2)).filter((row) => row.reserve)).toHaveLength(2);
    expect(
      newYearGuide(events, monday, day).some(
        (row) => row.reserve && row.pick && row.date === monday
      )
    ).toBe(false);
  });

  it('links every source-only entry, validates dates and preserves unknown start times', () => {
    const guide = newYearGuide([], from, day);
    expect(guide).toHaveLength(extra.length);
    expect(new Set(guide.map((e) => [e.date, e.venue, e.title].join('|'))).size).toBe(guide.length);
    for (const e of guide) {
      expect(new URL(e.href).protocol).toBe('https:');
      expect(e.timeLabel).toMatch(e.time ? /^\d{1,2}:\d\d [AP]M$/ : /^Time TBA$/);
    }
    for (const id of Object.keys(edits))
      expect(id).toMatch(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
  });
});
