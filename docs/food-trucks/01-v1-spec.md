# /food-trucks V1 spec (2026-12-20)

A page that shows where Asheville's food trucks are, on which days, with links to each truck and
its menu. Matt's choices: schedule first, then a directory of every active truck; no Facebook;
Instagram through Meta's API, added 2026-12-21 when the token got the permission it needed. Research: `claude/food-trucks/scraping-explore/` in the main checkout
(gitignored), above all `SUMMARY.md`, `02-venues.md`, `codex-05-verify-venues.md`,
`03-truck-websites.md`, `04-aggregators-and-db.md`.

## Principles

- **Simple.** One table, two JSON files, one cron. No admin queue, no user-entered data.
- **Never invent a stop.** A source that can't be read throws; it never returns [] for a page it
  didn't recognize. Every stop links its source.
- **Imperfect beats missing.** No human approval. The page says plans change and to check the truck.
- **Nothing private gets out.** Calendars hold personal and private entries (one venue's has a
  babysitting reminder). See `trusted` below.

## Pieces

| Piece                                      | Where                                                                            |
| ------------------------------------------ | -------------------------------------------------------------------------------- |
| Truck directory (committed, hand-editable) | `data/food-trucks/trucks.json`: `FoodTruck[]`                                    |
| Places trucks stop at                      | `data/food-trucks/places.json`: `Place[]`                                        |
| Scraped dated stops                        | table `food_truck_stops` (migration `drizzle/0032_food_truck_stops.sql`)         |
| Types                                      | `lib/food-trucks/types.ts` (the contract; change it only through the lead)       |
| Venue readers                              | `lib/food-trucks/sources/venues.ts` + helpers beside it, exports `VENUE_SOURCES` |
| Truck-side readers                         | `lib/food-trucks/sources/trucks.ts` + helpers, exports `TRUCK_SOURCES`           |
| Name/place matching                        | `lib/food-trucks/match.ts`                                                       |
| Refresh                                    | `lib/food-trucks/refresh.ts`, run by `/api/cron/food-trucks` (3x a day)          |
| Read                                       | `lib/db/queries/foodTrucks.ts`: `getFoodTrucksData()`                            |
| Page                                       | `app/food-trucks/page.tsx`, `components/food-trucks/*`                           |

## Refresh rules

1. Every source is read on its own, with a timeout, a few at a time. One failing never stops others.
2. A successful read replaces that source's stops from today on, in one transaction. So a stop the
   source dropped goes away. Past rows stay.
3. A read that comes back empty when the source had 3+ upcoming stops counts as a failure ("went
   empty"), unless they've been gone for every run in 3 days (then believe it).
4. A failed source keeps its old stops. The page hides stops whose `checked_at` is over 7 days old.
5. Truck names match `trucks.json` by normalized name or alias, exactly; no fuzzy guessing beyond
   normalization (case, accents, punctuation, "food truck", "the", LLC). Unmatched names are
   listed in the job result. An unmatched stop is stored with `truck_key` null, and shown only when
   the source is `trusted` (a list that holds nothing but public food trucks).
6. Private stops (weddings, staff lunches, "private event", schools, hospitals' staff days) are
   dropped by the reader.
7. Times are Eastern wall clock `HH:MM`, null when the source gives none. Never fill a venue's
   opening hours in as the truck's hours.
8. AI reading (text or image schedules) must be checked in code: the date is real, in the horizon,
   and its weekday matches when the source prints one.

## Read rules

- The same truck, date and place from two sources is one stop: keep the one with times (the venue's
  if both), list both sources.
- `today` is the Eastern date. Horizon 60 days.
- Fixed trucks (a usual spot with hours) appear on each day they're open, in the UI, worked out
  from `usualSpot.hours`. They are not rows in the table.

## Page

- A day strip (today, tomorrow, ...) with how many trucks each day has; the chosen day lists stops
  grouped by place, times first, with an "open now" mark; a map of that day; then the trucks open at
  their usual spot that day.
- Below: every active truck, searchable, with cuisine chips, next stop(s) or usual spot, and links
  (menu, website, Instagram, Facebook, order). A truck with neither says to check its social page.
- Google stars on a card and links to a truck's reviews in its popup (added 2026-12-26; see
  CLAUDE.md, "Food trucks").
- Works on a 360px phone first. Dark mode. Server-rendered content for the first view.
- Plain words. No jargon like "sources", "scraped", "unverified".
