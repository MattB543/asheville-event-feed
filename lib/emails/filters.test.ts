import { describe, expect, it, vi } from 'vitest';
import {
  cleanFilters,
  cleanRequest,
  defaultFrequency,
  describeFilters,
  feedPath,
  filtersFromFeed,
} from './filters';

const FEED = {
  search: '',
  dateFilter: 'all' as const,
  customDateRange: { start: null, end: null },
  selectedDays: [],
  selectedTimes: [],
  priceFilter: 'any' as const,
  customMaxPrice: null,
  tagsInclude: [],
  tagsExclude: [],
  selectedLocations: [],
  selectedZips: [],
};

describe('cleanFilters', () => {
  it('gives the same filters in one fixed form', () => {
    expect(
      cleanFilters({ tagsInclude: ['Trivia', 'Comedy', 'Trivia'], search: '  open  mic ' })
    ).toEqual({ search: 'open mic', tagsInclude: ['Comedy', 'Trivia'] });
    expect(JSON.stringify(cleanFilters({ days: [4, 2] }))).toBe(
      JSON.stringify(cleanFilters({ days: [2, 4, 4] }))
    );
  });

  it('is null when nothing narrows the events', () => {
    expect(cleanFilters({})).toBeNull();
    expect(cleanFilters({ search: '  ', tagsInclude: [] })).toBeNull();
    expect(cleanFilters({ days: [0, 1, 2, 3, 4, 5, 6] })).toBeNull();
  });

  it('refuses links, control characters and anything too long', () => {
    // Whoever owns the address sees these words, and may not be the one who typed them
    for (const search of [
      'win at https://evil.example',
      'www.evil.example',
      'evil.com/prize',
      'visit evil.com',
      'a\nb',
      'a\u202eb',
      'x'.repeat(61),
    ]) {
      expect(cleanFilters({ search }), search).toBeNull();
      expect(cleanFilters({ venue: search }), search).toBeNull();
      expect(cleanFilters({ tagsInclude: [search] }), search).toBeNull();
    }
    expect(
      cleanFilters({ tagsInclude: Array.from({ length: 26 }, (_, i) => `tag ${i}`) })
    ).toBeNull();
    expect(
      cleanFilters({
        tagsInclude: Array.from({ length: 25 }, (_, i) => `${i} ${'é'.repeat(50)}`),
      })
    ).toBeNull();
  });

  it('keeps names with dots and symbols', () => {
    for (const search of [
      'Dr. Dog',
      'St. Paul & The Broken Bones',
      'R.E.M',
      'AC/DC',
      'D&D',
      '80’s',
    ]) {
      expect(cleanFilters({ search }), search).toEqual({ search });
    }
  });

  it('refuses values the feed doesn’t have', () => {
    expect(cleanFilters({ days: [7] })).toBeNull();
    expect(cleanFilters({ zips: ['2880'] })).toBeNull();
    expect(cleanFilters({ price: 'cheap' })).toBeNull();
    expect(cleanFilters({ dateStart: '2027-02-30' })).toBeNull();
    expect(cleanFilters({ dateStart: '2027-02-03', dateEnd: '2027-02-01' })).toBeNull();
  });
});

describe('cleanRequest', () => {
  it('ignores filters and frequency on the Thursday email and the Top 30', () => {
    expect(cleanRequest({ kind: 'top30', filters: { search: 'x' }, frequency: 'daily' })).toEqual({
      kind: 'top30',
      filters: {},
      frequency: 'weekly',
    });
    expect(cleanRequest({ kind: 'thursday' })?.frequency).toBe('weekly');
    expect(cleanRequest({ kind: 'camps' })).toBeNull();
  });

  it('defaults to daily for words, venues and organizers, weekly for a tag on its own', () => {
    expect(defaultFrequency({ search: 'trivia' })).toBe('daily');
    expect(defaultFrequency({ venue: 'The Grey Eagle' })).toBe('daily');
    expect(defaultFrequency({ tagsInclude: ['Trivia'] })).toBe('weekly');
    expect(
      cleanRequest({ kind: 'search', filters: { search: 'jam' }, frequency: 'hourly' })
    ).toEqual({
      kind: 'search',
      filters: { search: 'jam' },
      frequency: 'daily',
    });
  });
});

describe('describeFilters', () => {
  it.each([
    [{ tagsInclude: ['Trivia'], locations: ['West Asheville'] }, 'Trivia in West Asheville'],
    [{ venue: 'The Grey Eagle' }, 'Anything at The Grey Eagle'],
    [{ organizer: 'Asheville Hikers' }, 'Anything from Asheville Hikers'],
    [{ search: 'contra dance' }, 'Events matching “contra dance”'],
    [{ price: 'free' as const }, 'Free events'],
    [
      { tagsInclude: ['Trivia'], days: [4], times: ['evening' as const], price: 'free' as const },
      'Trivia on Thursdays in the evening, free',
    ],
    [{ days: [0, 6] }, 'Events on weekends'],
    [{ days: [0, 5, 6] }, 'Events on Fridays to Sundays'],
    [{ search: 'jazz', maxPrice: 15 }, 'Events matching “jazz”, $15 or less'],
    [{ tagsInclude: ['A', 'B', 'C', 'D', 'E'] }, 'A, B, C and 2 more'],
    [
      { tagsInclude: ['Comedy'], dateStart: '2027-01-05', dateEnd: '2027-01-09' },
      'Comedy from Jan 5 to Jan 9',
    ],
    [{ search: 'music', tagsExclude: ['Karaoke'] }, 'Events matching “music”, but not Karaoke'],
  ])('%j is "%s"', (filters, label) => {
    expect(describeFilters(filters)).toBe(label);
  });
});

describe('the feed’s filters', () => {
  it('become an alert, and the alert links back to the same feed', () => {
    const filters = filtersFromFeed({
      ...FEED,
      search: 'trivia',
      dateFilter: 'dayOfWeek',
      selectedDays: [4],
      selectedTimes: ['evening'],
      priceFilter: 'free',
      selectedLocations: ['asheville'],
    });
    expect(filters).toEqual({
      search: 'trivia',
      days: [4],
      times: ['evening'],
      price: 'free',
      locations: ['asheville'],
    });
    const url = new URL(feedPath(filters!), 'https://www.avlgo.com');
    expect(url.pathname).toBe('/events');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      search: 'trivia',
      dateFilter: 'dayOfWeek',
      days: '4',
      times: 'evening',
      priceFilter: 'free',
      locations: 'asheville',
    });
  });

  it('are no alert when only a passing day is picked', () => {
    expect(filtersFromFeed(FEED)).toBeNull();
    expect(filtersFromFeed({ ...FEED, dateFilter: 'today' })).toBeNull();
    // "This weekend" means every weekend in an alert
    expect(filtersFromFeed({ ...FEED, dateFilter: 'weekend' })).toEqual({ days: [0, 5, 6] });
  });

  it('keep an end date that has no start, by starting today', () => {
    vi.useFakeTimers({ now: new Date('2027-01-05T15:00:00Z') });
    const params = new URL(feedPath({ dateEnd: '2027-02-01' }), 'https://www.avlgo.com');
    vi.useRealTimers();
    expect(Object.fromEntries(params.searchParams)).toEqual({
      dateFilter: 'custom',
      dateStart: '2027-01-05',
      dateEnd: '2027-02-01',
    });
  });

  it('look for a venue by its name without "The"', () => {
    expect(feedPath({ venue: 'The Grey Eagle' })).toBe('/events?search=Grey+Eagle');
  });
});
