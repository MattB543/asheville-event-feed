import { describe, expect, it } from 'vitest';
import type { CampCard, Milestone } from './contract';
import { checkExtraction } from './extract';

function opening(date: string, kind: Milestone['kind'] = 'opens'): Milestone {
  return {
    audience: 'public',
    kind,
    date,
    time: null,
    precision: 'date',
    certainty: 'announced',
    text: 'Registration for 2027 opens August 17th',
    url: 'https://example.com/dates',
    year: 2027,
    confidence: 'high',
  };
}

function checked(start: string | null, registration: Milestone[], year = 2027) {
  const card: CampCard = {
    name: 'River Camp',
    type: 'overnight',
    categories: [],
    description: '',
    camp_page_url: null,
    registration_url: null,
    season: { year, status: 'posted', start, end: null, text: null },
    ages: null,
    grades: null,
    sites: [],
    hours: null,
    extended_care: null,
    prices: [],
    sessions: [],
    registration,
    last_year_registration_opened: null,
    availability: null,
    financial_aid: null,
    special_needs: null,
    lunch: null,
    transportation: null,
    sources: [],
    confidence: 'high',
    review_notes: null,
  };
  const extraction = checkExtraction({
    provider_name: 'River Camp',
    website_url: null,
    notes: null,
    excluded: [],
    cards: [card],
  });
  return extraction.cards[0];
}

describe('a registration that opens after camp starts', () => {
  it('is left out, and the card goes to review', () => {
    const card = checked('2027-06-06', [opening('2027-08-17'), opening('2027-01-10')]);
    expect(card.registration.map((milestone) => milestone.date)).toEqual(['2027-01-10']);
    expect(card.confidence).toBe('medium');
    expect(card.review_notes).toContain('public opening 2027-08-17 is after camp starts');
  });

  it('stays when it opens before camp, or is a deadline', () => {
    const dates = [opening('2026-08-17'), opening('2027-06-20', 'deadline')];
    expect(checked('2027-06-06', dates).registration).toEqual(dates);
  });

  it("stays when that summer's first day isn't known", () => {
    // A malformed one too, which sorts before every real date
    for (const start of ['', '2027-00-01'])
      expect(checked(start, [opening('2027-01-10')]).registration).toHaveLength(1);
    expect(checked(null, [opening('2027-08-17')]).registration).toHaveLength(1);
    expect(checked('2026-06-07', [opening('2027-08-17')], 2026).registration).toHaveLength(1);
  });
});
