import { describe, expect, it } from 'vitest';
import {
  buildGroupJsonLd,
  buildGroupMetaDescription,
  buildGroupTitle,
  groupTown,
} from './groupSeo';

const GROUP = {
  slug: 'avl-writers',
  name: 'AVL Writers',
  description: 'A peer critique and writing group.',
  schedule: 'Weekly',
  homeBase: 'Westville Pub, West Asheville',
  meetupUrl: 'https://www.meetup.com/avl-writers/',
  upcoming: [{ href: '/events/weekly-critique-2026-12-23-abc123', title: 'Weekly Critique' }],
};

describe('groupTown', () => {
  it.each([
    ['Pisgah Brewing, Black Mountain', 'Black Mountain'],
    ['Westville Pub, West Asheville', 'Asheville'],
    ['Jack of the Wood', null],
    // Two towns, so neither is the group's
    ['Black Mountain and Asheville', null],
    ['Asheville area', null],
    // Streets named after towns
    ['Panera Bread, Hendersonville Rd, Asheville', 'Asheville'],
    ['Asheville YMCA, Woodfin St', 'Asheville'],
    ['Rice Pinnacle, Bent Creek', null],
    [null, null],
  ])('%s -> %s', (homeBase, town) => {
    expect(groupTown(homeBase)).toBe(town);
  });
});

describe('buildGroupTitle', () => {
  it.each([
    ['AVL Writers', 'Westville Pub, West Asheville', 'AVL Writers in Asheville, NC: Events & Info'],
    ['Meditation in Asheville', 'Asheville', 'Meditation in Asheville: Events & Info'],
    ["Asheville's Bored Game Geeks", null, "Asheville's Bored Game Geeks: Events & Info"],
    [
      'Black Mountain Bluegrass Jam',
      'Pisgah Brewing, Black Mountain',
      'Black Mountain Bluegrass Jam: Events & Info',
    ],
    ['Bakery Ride', 'Bent Creek', 'Bakery Ride near Asheville, NC: Events & Info'],
    [
      'WNC Disc Golf, North Carolina',
      'Buncombe County',
      'WNC Disc Golf, North Carolina: Events & Info',
    ],
    // No room for both: the place matters more
    [
      'Western North Carolina Scale Model Club',
      'Asheville',
      'Western North Carolina Scale Model Club in Asheville, NC',
    ],
  ])('%s (%s) -> %s', (name, homeBase, title) => {
    expect(buildGroupTitle({ name, homeBase })).toBe(title);
  });
});

describe('buildGroupMetaDescription', () => {
  it('adds the place, the schedule and what is on the page', () => {
    expect(buildGroupMetaDescription(GROUP)).toBe(
      'A peer critique and writing group. Asheville, NC. When: Weekly. Events and similar groups on AVL GO.'
    );
  });

  it('names the town when the description only names Asheville', () => {
    const description = 'Asheville guitarists of every level.';
    expect(buildGroupMetaDescription({ ...GROUP, description, homeBase: 'Fairview' })).toContain(
      'level. Fairview, NC.'
    );
  });

  it('leaves out a place the description already names, and stays within 160 characters', () => {
    const description = `Asheville writers ${'who share new pages and read them aloud '.repeat(5)}.`;
    const text = buildGroupMetaDescription({ ...GROUP, description });
    expect(text.length).toBeLessThanOrEqual(160);
    expect(text).not.toContain('Asheville, NC.');
  });
});

describe('buildGroupJsonLd', () => {
  const [page, organization] = buildGroupJsonLd(GROUP, '/avl_writers.jpg', 'https://www.avlgo.com')[
    '@graph'
  ];

  it('describes the page, its breadcrumbs and its events as links', () => {
    expect(page).toMatchObject({
      '@type': 'WebPage',
      url: 'https://www.avlgo.com/groups/avl-writers',
      about: { '@id': 'https://www.avlgo.com/groups/avl-writers#group' },
      primaryImageOfPage: { url: 'https://www.avlgo.com/avl_writers.jpg' },
    });
    const text = JSON.stringify(page);
    expect(text).toContain('"position":3,"name":"AVL Writers"');
    expect(text).toContain('https://www.avlgo.com/events/weekly-critique-2026-12-23-abc123');
    // Incomplete Event markup is an error in Search Console; the events' own pages have it
    expect(text).not.toContain('"Event"');
  });

  it('counts every upcoming event, though it names only the first ten', () => {
    const upcoming = Array.from({ length: 12 }, (_, i) => ({
      href: `/events/e${i}`,
      title: `E${i}`,
    }));
    const [longPage] = buildGroupJsonLd({ ...GROUP, upcoming }, null, 'https://www.avlgo.com')[
      '@graph'
    ];
    const list = longPage.mainEntity;
    expect(list?.numberOfItems).toBe(12);
    expect(list?.itemListElement).toHaveLength(10);
    expect(longPage.primaryImageOfPage).toBeUndefined();
  });

  it('gives the group its own links, and no claim the listing does not make', () => {
    expect(organization).toMatchObject({
      '@type': 'Organization',
      sameAs: ['https://www.meetup.com/avl-writers/'],
      areaServed: { name: 'Asheville' },
    });
    const [, bare] = buildGroupJsonLd(
      { ...GROUP, meetupUrl: null, homeBase: 'Bent Creek' },
      null,
      'https://www.avlgo.com'
    )['@graph'];
    expect(bare).toMatchObject({ sameAs: undefined, areaServed: undefined });
  });
});
