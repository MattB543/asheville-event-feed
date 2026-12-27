# CLAUDE.md - Asheville Event Feed

## Project Overview

Asheville Event Feed (AVL GO) is a Next.js web application that aggregates local events from 10+ sources for the Asheville, NC area. It features AI-powered event tagging, image generation, semantic search, and user authentication with Supabase.

### Core Functionality

- **Event Aggregation**: Scrapes events from 10+ sources (AVL Today, Eventbrite, Meetup, Facebook, venue calendars, and more)
- **AI Enhancement**: Auto-generates tags, images, summaries, and embeddings using Claude and Google Gemini
- **Semantic Search**: Vector similarity search via pgvector for intelligent event discovery
- **AI Chat**: Conversational event discovery powered by Claude / OpenRouter
- **User Authentication**: Supabase Auth with Google OAuth
- **Curator Profiles**: Public curated event lists at `/u/[slug]`
- **Poster Uploads**: Users photograph flyers at `/posters`; Gemini vision reads the events off them and inserts them with `source: 'POSTER'`
- **User Preferences**: Server-synced filtering preferences
- **Data Management**: PostgreSQL with automatic deduplication (rule-based + AI-powered)

---

Reminders for Claude:

- Only make changes that are directly requested or very obvious next steps. Keep solutions simple and focused.
- Always read and understand relevant files before proposing edits. Do not speculate about code you have not inspected.

---

## Tech Stack

| Layer            | Technology                                                                           |
| ---------------- | ------------------------------------------------------------------------------------ |
| Framework        | Next.js 16 (App Router)                                                              |
| Language         | TypeScript                                                                           |
| Database         | PostgreSQL (Supabase) with pgvector                                                  |
| ORM              | Drizzle ORM                                                                          |
| AI - Text        | Claude API (`claude-sonnet-5-5`): tags, summaries, scores, dedup, verify, news, chat |
| AI - Vision      | Google Gemini (`gemini-3.7-flash`, poster extraction)                                |
| AI - Embeddings  | Google Gemini (`gemini-embedding-001`, 1536 dimensions)                              |
| AI - Chat        | Claude API + OpenRouter fallback                                                     |
| Authentication   | Supabase Auth + Google OAuth                                                         |
| Image Storage    | Supabase Storage                                                                     |
| Styling          | Tailwind CSS v4                                                                      |
| Deployment       | Vercel (with Fluid Compute + cron jobs)                                              |
| Image Processing | Sharp (compression)                                                                  |

---

## Directory Structure

```
asheville-event-feed/
├── app/                          # Next.js App Router
│   ├── api/
│   │   ├── cron/
│   │   │   ├── scrape/route.ts   # Scraping cron (every 6h)
│   │   │   ├── ai/route.ts       # AI processing cron (every 6h, +10min)
│   │   │   ├── cleanup/route.ts  # Dead event cleanup (8x daily)
│   │   │   └── dedup/route.ts    # AI deduplication (daily 5AM ET)
│   │   ├── chat/route.ts         # AI conversational discovery
│   │   ├── preferences/route.ts  # User preferences sync
│   │   ├── events/
│   │   │   ├── [id]/favorite/    # Event favoriting
│   │   │   ├── submit/           # Event submission (form)
│   │   │   ├── submit-url/       # Event submission (URL)
│   │   │   └── report/           # Event reporting
│   │   ├── export/
│   │   │   ├── xml/              # RSS XML export
│   │   │   └── markdown/         # Markdown export
│   │   ├── curate/               # Curate events
│   │   ├── curator/
│   │   │   ├── settings/         # Curator profile settings
│   │   │   └── [slug]/           # Public curator data
│   │   ├── posters/
│   │   │   ├── upload/           # Poster upload + inline pipeline
│   │   │   └── [id]/moderate/    # Approve/deny (admins)
│   │   └── health/route.ts       # Health check
│   ├── admin/posters/page.tsx    # Poster moderation queue (unlisted)
│   ├── posters/page.tsx          # Community poster feed
│   ├── groups/page.tsx           # Group Directory
│   ├── groups/[slug]/page.tsx    # One group: next event, similar groups, Top 30, past events
│   ├── emails/page.tsx           # Sign up for emails, no account; emails/manage to change or stop
│   ├── auth/
│   │   ├── callback/route.ts     # OAuth callback
│   │   ├── confirm/route.ts      # Email confirmation
│   │   └── signout/route.ts      # Sign out
│   ├── events/[slug]/page.tsx    # Individual event pages
│   ├── events/this-weekend/page.tsx # Friday to Sunday, all on the server
│   ├── login/page.tsx            # Login page
│   ├── profile/page.tsx          # User profile
│   ├── u/[slug]/page.tsx         # Curator profiles
│   ├── globals.css               # Tailwind imports
│   ├── layout.tsx                # Root layout
│   └── page.tsx                  # Main page (SSR event fetch)
├── components/
│   ├── AIChatModal.tsx           # AI chat interface
│   ├── AuthProvider.tsx          # Auth context provider
│   ├── CurateModal.tsx           # Curate event modal
│   ├── CuratedEventList.tsx      # Curated events display
│   ├── CuratorProfileCard.tsx    # Curator profile display
│   ├── CuratorProfileSettings.tsx # Curator settings form
│   ├── ErrorBoundary.tsx         # React error boundary
│   ├── EventCard.tsx             # Individual event display
│   ├── EventCardSkeleton.tsx     # Loading skeleton
│   ├── EventFeed.tsx             # Main feed with filtering
│   ├── FirstEvents.tsx           # The feed's first events, in the page's HTML
│   ├── FilterBar.tsx             # Search/filter UI
│   ├── GoogleSignInButton.tsx    # Google OAuth button
│   ├── SettingsModal.tsx         # Block hosts/keywords settings
│   ├── SubmitEventButton.tsx     # Submit event trigger
│   ├── SubmitEventModal.tsx      # Event submission form
│   ├── ThemeProvider.tsx         # Dark mode provider
│   ├── ThemeToggle.tsx           # Dark/light toggle
│   ├── UserMenu.tsx              # User account menu
│   ├── posters/                  # Poster feed, upload modal, admin queue
│   ├── groups/                   # Directory search/chips (client), group card, event cards
│   └── Providers.tsx             # Combined providers
├── lib/
│   ├── ai/
│   │   ├── provider-clients.ts   # Claude + Gemini clients
│   │   ├── tagAndSummarize.ts    # AI tags + summary (one call)
│   │   ├── scoring.ts            # AI event scores
│   │   ├── posterExtraction.ts   # Gemini vision poster reading
│   │   ├── eventVerification.ts  # AI verify against the source page
│   │   ├── embedding.ts          # Vector embedding generation
│   │   └── aiDeduplication.ts    # AI-powered duplicate detection
│   ├── cache/
│   │   └── invalidation.ts       # Cache invalidation utilities
│   ├── config/
│   │   ├── defaultFilters.ts     # Default spam filter keywords
│   │   ├── env.ts                # Environment variable handling
│   │   ├── tagCategories.ts      # Tag categorization
│   │   └── zipNames.ts           # Zip code mappings
│   ├── db/
│   │   ├── index.ts              # Database connection (lazy proxy)
│   │   ├── schema.ts             # Drizzle schema definition
│   │   └── similaritySearch.ts   # Vector similarity queries
│   ├── hooks/
│   │   ├── useDebounce.ts        # Debounce hook for search
│   │   └── usePreferenceSync.ts  # Preference sync hook
│   ├── notifications/
│   │   └── slack.ts              # Slack webhook notifications
│   ├── emails/                   # Email alerts: sign-up, matching, picks, templates, the daily send
│   ├── groups/
│   │   ├── matchKeys.ts          # How an event matches a group (meetup / series keys)
│   │   ├── relatedGroups.ts      # "Similar groups" on a group page
│   │   └── categories.ts         # Directory categories + labels
│   ├── posters/
│   │   ├── processUpload.ts      # Upload pipeline (normalize → extract → publish)
│   │   └── promoteExtractions.ts # Extraction → event matching + insert
│   ├── scrapers/
│   │   ├── avltoday.ts           # AVL Today/CitySpark
│   │   ├── eventbrite.ts         # Eventbrite
│   │   ├── meetup.ts             # Meetup GraphQL
│   │   ├── facebook.ts           # Facebook (main)
│   │   ├── facebook-*.ts         # Facebook variants (4 files)
│   │   ├── harrahs.ts            # Harrah's Cherokee Center
│   │   ├── orangepeel.ts         # Orange Peel
│   │   ├── greyeagle.ts          # Grey Eagle
│   │   ├── livemusicavl.ts       # Live Music Asheville
│   │   ├── exploreasheville.ts   # Explore Asheville
│   │   ├── misfitimprov.ts       # Misfit Improv
│   │   ├── udharma.ts            # UDharma
│   │   ├── ncstage.ts            # NC Stage
│   │   ├── storyparlor.ts        # Story Parlor
│   │   └── types.ts              # Shared scraper types
│   ├── supabase/
│   │   ├── client.ts             # Browser Supabase client
│   │   ├── server.ts             # Server Supabase client
│   │   ├── middleware.ts         # Auth middleware
│   │   ├── preferences.ts        # Preferences sync logic
│   │   ├── storage.ts            # Image storage utilities
│   │   └── curatorProfile.ts     # Curator profile queries
│   └── utils/
│       ├── auth.ts               # Auth token verification
│       ├── deduplication.ts      # Rule-based deduplication
│       ├── formatPrice.ts        # Price string formatting
│       ├── icsGenerator.ts       # ICS calendar export
│       ├── locationFilter.ts     # NC location filtering
│       ├── retry.ts              # Fetch retry utility
│       ├── slugify.ts            # URL slug generation
│       └── ...                   # Additional utilities
├── scripts/                      # CLI utility scripts
└── drizzle.config.ts             # Drizzle Kit configuration
```

---

## Database Schema

PostgreSQL database hosted on Supabase with pgvector extension.

### `events` Table

```typescript
{
  id: uuid (primary key, auto-generated),
  sourceId: text (ID from source platform),
  source: text ('AVL_TODAY' | 'EVENTBRITE' | 'MEETUP' | 'FACEBOOK' | 'POSTER' | ...),
  title: text,
  description: text (nullable),
  startDate: timestamp with timezone,
  location: text (nullable),
  zip: text (nullable),
  organizer: text (nullable),
  price: text (nullable, e.g., "$20", "Free", "Unknown"),
  url: text (unique constraint - prevents duplicates),
  imageUrl: text (nullable, Supabase Storage URL or external),
  tags: text[] (array of tag strings),
  createdAt: timestamp (default now),
  updatedAt: timestamp (when event data changes),
  lastSeenAt: timestamp (every time scraper sees event),
  hidden: boolean (default false, for admin moderation),
  // Facebook engagement
  interestedCount: integer (Facebook interested count),
  goingCount: integer (Facebook going count),
  // Recurring events
  timeUnknown: boolean (true if source only provided date),
  recurringType: text ('daily' | null),
  recurringEndDate: timestamp (when recurring event ends),
  // User engagement
  favoriteCount: integer (default 0),
  // AI-generated fields
  aiSummary: text (1-2 sentence structured summary),
  embedding: vector(1536) (Gemini embedding for semantic search),
  // Dedup soft-delete (dedup no longer hard-deletes)
  dedupedAt: timestamp (set when removed as a duplicate; NULL = live; excluded from feed + dedup input; cleared by the scrape upsert when the title or start changes),
  dedupSkip: boolean (manual "never auto-dedup this row" flag; to restore a bad merge set dedupedAt=NULL and dedupSkip=true),
  // Dead-URL soft-delete (cleanup no longer hard-deletes dead events)
  deadAt: timestamp (set when the source URL 404s; NULL = live; excluded from feed; restore with deadAt=NULL)
  editedFields: jsonb (admin-edited field -> its value before the first edit; the scrape, verify and dedup leave those fields alone)
}
```

**Indexes**: `startDate`, `source`, `tags` (GIN). `embedding` has no index, on purpose (see Semantic Search).

### `submittedEvents` Table

User-submitted event suggestions awaiting review.

### `userPreferences` Table

Server-synced user preferences (blocked hosts, keywords, hidden events, favorites, email digests).

```typescript
{
  userId: uuid (primary key, from Supabase auth),
  blockedHosts: text[] (organizers to hide),
  blockedKeywords: text[] (keywords to hide),
  hiddenEvents: jsonb (array of {title, organizer} fingerprints),
  useDefaultFilters: boolean (default true),
  favoritedEventIds: text[] (event IDs),
  filterSettings: jsonb (optional filter settings),
  // Email digest settings
  emailDigestFrequency: text ('none' | 'daily' | 'weekly'),
  emailDigestLastSentAt: timestamp (when last digest was sent),
  emailDigestTags: text[] (optional tag filter for digests),
  updatedAt: timestamp
}
```

### `curatorProfiles` Table

Curator profile data (slug, display name, bio, public visibility).

### `curatedEvents` Table

Events curated by users with optional notes.

### `posterUploads` Table

One row per uploaded poster photo. Single status state machine:
`processing` → `failed` | `pending_review` | `published` | `denied`.

- `imagePath` — object path in the **private** `poster-uploads` ingress bucket
- `publicImageUrl` — set only once published (copied to `event-images/posters/{uploadId}.jpg`); cleared on a takedown
- `imageHash` — sha256 of the normalized JPEG; exact re-uploads short-circuit before any AI spend
- `imageWidth` / `imageHeight` — dimensions of the image actually PUBLISHED (the auto-crop when there is one, otherwise the normalized JPEG), written by `publishPosterImage`. The `/posters` masonry needs each poster's aspect ratio server-side to reserve its tile before the image decodes; without them the wall reflows as it loads. Nullable only for rows predating the column (`scripts/backfill-poster-dimensions.ts` fills those in)
- `safetyReason` — why the AI flagged it (`GEMINI_BLOCKED:<reason>` for a Gemini hard block, which produces no extractions)
- `errorMessage` / `rawModelOutput` — failure detail, shown in the moderation queue
- `reviewedAt` — set on approve/deny, so "AI said safe" and "admin approved" stay distinguishable

### `posterExtractions` Table

One row per poster detected in an upload, and one row per printed date on a
multi-date flyer (rows sharing an `ordinal` came off the same poster). `outcome`
is `created` | `matched_existing` | `skipped_no_date` | `skipped_past` |
`skipped_non_nc` | `failed`, with `eventId` pointing at the resulting event.
Promotion is idempotent: settled outcomes are left alone and `failed` rows are
retried, so approving an already-published upload is the retry path.

### `groups` Table

One row per recurring community group in the Group Directory (`/groups`), seeded
from the committed `data/groups/directory.json` by `scripts/groups/seed-groups.ts`
(migration `drizzle/0018_groups.sql`). `directory_key` is the stable identity
(`c:<candidate slug>` | `m:<meetup urlname>`) the seed upserts on; `slug` can change.
`hidden` is the moderation kill switch and the seed never writes it.

There is **no link table and no `events.group_id`**: `match_keys` (`text[]`) holds
`meetup:<urlname>` and `series:<normalizeTitle(title)>|<lower(trim(organizer))>`
keys, and `lib/db/queries/groups.ts` matches events at read time (one SQL prefilter
by urlname / organizer, then `eventMatchKey` in JS). Known limits: a group that
renames its series or changes its organizer string stops matching until a key is
added, and when dedup keeps a different-source copy of a group's event, that event
drops off the group page.

### `event_tracks` and `playlist_picks` Tables

State for the weekly Spotify playlist (migration `drizzle/0021_playlist.sql`),
which used to live in files on one Mac. `event_tracks` has one row per music
event the weekly job has looked at: the headliner the AI read from the title, or
`skip_reason` when it isn't a single-act show, then the Spotify track. A row is
never re-asked, and a recurring show reuses an earlier row with the same title.
A null `spotify_track_id` with an `artist` means Spotify had no match.
`playlist_picks` is each week's playlist in order (`week_start` is the ET date it
was built), so the page lists exactly what's on Spotify; `sold_out` is checked
once, when the playlist is built.

`genre_notes` (migration `drizzle/0022_genre_notes.sql`) holds one AI-written line
per unusual genre tag ("Zydeco": accordion-led dance music from Louisiana), shown as
a tooltip on /playlist. A null `note` means the genre is common enough to need none;
either way the weekly job never asks about it again.

### `top30_ranks` Table

The order of the Top 30 "Meet people" (`social`) and "Asheville weird" (`weird`) lists
(migration `drizzle/0028_top30_ranks.sql`, applied 2026-11-18; code in
`lib/top30/headToHead.ts`). One row per ranked event: `category`, `event_id`, `rank`, and
the `title` that was ranked. `queryTop30CategoryEvents` lists ranked events first, in rank
order, then everything else by that list's 1-10 score (ties by overall score), which is the
whole order when the table is empty. A rank counts only while the event still has that
title (a renamed row is a different event on the same URL). Each daily run replaces a
list's rows; a run that fails leaves them as they were. See "Top 30 head-to-head ranking".

### `letter_signatures` Table

Signatures on the open letter at `/plan` (migration `drizzle/0024_letter_signatures.sql`,
run on the live database by hand; queries in `lib/db/queries/letterSignatures.ts`, shared
types in `lib/letter/outagePlan.ts`). One row per `letter` and `user_id` (a Supabase auth
user, so the email is already verified and stays in `auth.users`). `status` is `pending` |
`approved` | `rejected`: private signatures are approved at once, public ones wait for the
admins, and an edit that changes a public signature's name, neighborhood or role puts
it back to `pending`. A rejection survives the signer's edits and their removal: removing a
rejected signature empties its name but keeps the row as a marker, so signing again stays rejected. The page counts every row
that isn't rejected and shows only public, approved names, read fresh on every request (no
cache: a cache fill racing a switch to private could keep serving the name). `revision` goes
up on every edit and review; a review is applied only at the revision the admin was shown
(409 otherwise), so an old Approve never publishes a newer, unreviewed name. The sign form
and review panel carry `ph-no-capture` so PostHog never records names.

### Camps tables (`camp_providers`, `camps`, `camp_sites`, `camp_views`, `camp_calendars`)

The `/camps` summer-camp directory (migrations `drizzle/0025_camps.sql`, `0026_camps_refresh.sql`, `0027_camps_last_extracted.sql` and `0030_camps_refresh_lines.sql`,
applied by hand; plan and decisions in `docs/camps/04-v2-plan.md`, build log in `05-v2-report.md`).
`camp_providers` is one row per provider from discovery (`data/camps/providers.json`; keys never
change). `camps` is one card per program: `card` is the `CampCard` the model extracted
(`lib/camps/contract.ts`), `override` holds Matt's fixes (top-level card keys that replace the
extracted ones), and the effective card is `{...card, ...override}`. Nothing checks the AI's facts
in code, except that a registration opening after camp starts is dropped (a date read into the wrong year): the model rates `confidence` per card and per registration date, and anything short of `high`
goes to Matt's queue at `/admin/camps`. `reviewed_hash` is `cardHash` of the card he confirmed
(description, confidence, notes and sources excluded: the AI rewords descriptions on most
re-extractions), so only a change of facts puts a camp back in the queue.
`camp_sites` are drop-off sites (Census geocoder; ORS only with a street address; `geocode_source
= 'hand'` is a pin Matt pasted, which imports never overwrite). The D3 radius (55 min day, 75
overnight from Pack Square) is applied in `queryCamps`; unplaced sites stay in unless their state is
far away. A site without a point takes its town's drive time from `data/camps/town-points.json` (`scripts/camps/town-points.ts`; shown as "~N min", `driveFromTown`), and a camp with no sites takes its provider's area town. Imports (`scripts/camps/import.ts` → `lib/camps/importCamps.ts`) never delete a camp, never change a slug, and skip extraction files older than the stored one. A camp is live only while its `last_extracted_at` equals its provider's `extracted_at`: a card the newest extraction no longer contains is retired (kept, not shown), never deleted. Since 2026-11-19 that takes two misses in a row (`missed_at` marks the first, and the camp stays live for that round), and since 2026-12-21 the second must be confirmed: Claude sometimes stops early and leaves out most of a provider's programs (109 camps of 41 providers in one night), or excludes one it merely didn't find, so the refresh asks it once more by name about every live camp it has no card for (`askAboutMissing`, `effort: 'medium'`). Only a camp that second reply excludes with a reason beginning "Gone:" is recorded as `dropped` and can be retired; one it can't account for stays listed, is named in the run's `outcomes[].unexplained`, and gets one second look, then is asked about again only when the provider's pages change (`missed_at` stays at the first miss). Also, a new card whose name is a typo away from a program the extraction otherwise lacks takes that program's name and key (a model typo, "Brevvard Distance Runners Camp", had retired the real camp). Cross-provider duplicates (the same camp listed by two providers) are dropped by `data/camps/duplicates.json`, reviewed decisions from `scripts/camps/find-duplicates.ts` candidates (fuzzy score >= 4, each pair reviewed by an Opus agent); `queryCamps` excludes them and a dropped camp's page redirects to the kept one.

### `food_truck_stops` Table

One row per dated stop a source lists (migration `drizzle/0032_food_truck_stops.sql`, run on
the live database 2026-12-21). `source` is a key from
`lib/food-trucks/sources/`; a good read of a source replaces its own rows from today on, so past rows
stay. The trucks and places themselves are committed JSON, not tables. See "Food trucks".

### `food_truck_logos` Table

One row per picture the weekly logo check found for a truck (migration
`drizzle/0033_food_truck_logos.sql`): `status` is `pending` | `approved` | `rejected` | `replaced`
(an approved one a newer approval took over), `look` an 8x8 fingerprint so the check never offers
a picture it has seen, and `image` the 480px WebP itself, served at
`/food-trucks/logos/<id>.webp` while pending or approved. See "Food trucks".

### `food_truck_reviews` Table

One row per truck and site (migration `drizzle/0035_food_truck_reviews.sql`, run by hand before
deploying): `score` is Google's stars or Facebook's percent who recommend it, `count` how many
reviews it rests on, `checked_at` when it was last read. No review text is kept. See "Food trucks".

### Email tables (`email_subscribers`, `email_alerts`, `email_alert_events`, `email_signups`)

The emails people sign up for without an account (migration `drizzle/0034_email_alerts.sql`, run by
hand before deploying). `email_subscribers` is one row per address: `status` is `pending` | `confirmed` |
`unsubscribed` | `bounced`, `token` is the private key in that person's links, `last_sent_on` the Eastern
date of their latest email. `email_alerts` is what each asked for: `kind` is `search` | `thursday` | `top30`,
`filters` the feed's filters, and nothing is sent for a row until its `confirmed_at` is set.
`email_alert_events` is which events went out for which alert, which is all that "new" rests on: an
event deleted and inserted again would be sent again. Deleting a subscriber deletes these. `email_signups`
has one row per sign-up attempt (keyed hashes of the connection and the mailbox) for the limits, cleared
after a day. See "Email alerts".

### Row Level Security (RLS)

RLS is enabled on all tables. Supabase's "RLS auto-enable trigger" is active, so new tables will have RLS enabled automatically. All database writes from the app go through server-side Drizzle ORM using `DATABASE_URL` (the `postgres` role), which bypasses RLS. RLS policies only govern access via Supabase's PostgREST API (the `anon` and `authenticated` roles exposed by the client-side anon key).

**Important:** Drizzle ORM does not manage RLS. When adding new tables via `drizzle-kit push`, you must manually create RLS policies and configure grants via SQL (Supabase Dashboard SQL Editor or a migration file). Without policies, RLS defaults to deny-all for `anon`/`authenticated`.

| Table                 | anon                 | authenticated                                     |
| --------------------- | -------------------- | ------------------------------------------------- |
| `events`              | SELECT               | SELECT                                            |
| `curated_events`      | SELECT               | SELECT, INSERT, UPDATE, DELETE (own)              |
| `curator_profiles`    | SELECT (public only) | SELECT (own + public), INSERT (own), UPDATE (own) |
| `matching_questions`  | SELECT (active only) | SELECT (active only)                              |
| `submitted_events`    | INSERT               | INSERT                                            |
| `user_preferences`    | —                    | SELECT, INSERT, UPDATE (own)                      |
| `newsletter_settings` | —                    | SELECT, INSERT, UPDATE (own)                      |
| `matching_profiles`   | —                    | SELECT, INSERT, UPDATE (own)                      |
| `matching_answers`    | —                    | SELECT, INSERT, UPDATE (own)                      |
| `cron_job_runs`       | —                    | —                                                 |
| `poster_uploads`      | —                    | —                                                 |
| `poster_extractions`  | —                    | —                                                 |
| `groups`              | —                    | —                                                 |
| `news_sources`        | —                    | —                                                 |
| `news_articles`       | —                    | —                                                 |
| `news_stories`        | —                    | —                                                 |
| `news_days`           | —                    | —                                                 |
| `event_tracks`        | —                    | —                                                 |
| `playlist_picks`      | —                    | —                                                 |
| `genre_notes`         | —                    | —                                                 |
| `season_picks`        | —                    | —                                                 |
| `season_settings`     | —                    | —                                                 |
| `letter_signatures`   | —                    | —                                                 |
| `top30_ranks`         | —                    | —                                                 |
| `camp_providers`      | —                    | —                                                 |
| `camps`               | —                    | —                                                 |
| `camp_sites`          | —                    | —                                                 |
| `camp_views`          | —                    | —                                                 |
| `camp_calendars`      | —                    | —                                                 |
| `food_truck_stops`    | —                    | —                                                 |
| `food_truck_logos`    | —                    | —                                                 |
| `food_truck_reviews`  | —                    | —                                                 |
| `email_subscribers`   | —                    | —                                                 |
| `email_alerts`        | —                    | —                                                 |
| `email_alert_events`  | —                    | —                                                 |
| `email_signups`       | —                    | —                                                 |

"Own" means the policy restricts access to rows where `user_id = auth.uid()` (or `profile_id` belongs to the user for `matching_answers`).

### Connection pool (`lib/db/index.ts`)

The app reaches Postgres through Supabase's transaction pooler (port 6543) with postgres.js,
5 connections per server instance. Every Drizzle query goes through `onePerConnection`, which
gives a connection one query at a time (since 2026-11-20). Without it postgres.js "pipelines":
when all 5 are busy it writes the next query to a connection that is still waiting for an answer
(one whose query has no bind parameters; a query with parameters never accepts a second).

What was measured, from Matt's PC on 2026-11-20, watching the client's socket: two queries
written together through the pooler got one answer, and the other had none when the test gave
up (8 seconds). Which side discards it, and whether it would ever be answered, isn't known.
On a warm pool of 5, 5 to 9 of 12 simultaneous queries were answered; with `onePerConnection`,
12 of 12 on every run. postgres.js matches answers to queries in order, so after a missing
answer a later one can go to the wrong query: in one trace a query got the next query's rows.
The burst tests never showed that, only unanswered queries.

- `npx tsx scripts/db/pooler-saturation.ts` repeats the measurement (read-only, about 120
  one-row reads, at most 8 seconds a scenario); `--plain` shows the old behaviour.
- The wrapper relies on `onexecute`, a postgres.js query option that isn't in its docs or
  types. `lib/db/onePerConnection.db.test.ts` fails if an upgrade changes it.
- It covers what Drizzle calls, `unsafe` and `begin`, and nothing else. **A nested
  transaction (`tx.transaction(...)` inside `db.transaction`) is refused with an error**: postgres.js sends
  the `SAVEPOINT` itself, where the wrapper can't hold it back, and nothing in the app nests.
  Tagged-template queries, `reserve()` and cancelling a queued query aren't handled either.
- Don't reach for `max_pipeline`: 1 still lets one query in behind another, and 0 breaks
  every transaction (`UNSAFE_TRANSACTION`, with the `BEGIN` left open on the connection).
- A script that makes its own `postgres()` client and runs queries at once needs the same
  wrapper, or `max: 1` with one query awaited at a time.
- The session pooler (port 5432) answered the same burst in the one test run against it. Each
  client connection there holds a database connection of its own (`max_connections` is 60), so
  moving the app to it is a separate decision.
- Not known: whether this ever happened in production. Vercel's logs for 2026-11-19 to 20
  (the day it keeps) had no function timeout; `cron_job_runs` has one run in 30 days that never
  finished (`ai`, 2026-11-07 06:20 UTC), cause unknown.

---

## API Routes

### Cron Jobs (require `Authorization: Bearer {CRON_SECRET}`)

| Route                        | Schedule                | Purpose                                                                              |
| ---------------------------- | ----------------------- | ------------------------------------------------------------------------------------ |
| `/api/cron/scrape`           | Every 6h at :00         | Scrape all sources, upsert to DB, rule-based dedup                                   |
| `/api/cron/verify`           | Every 3h at :05         | Verify events missing data via Jina + AI (30/run)                                    |
| `/api/cron/ai`               | Every 3h at :20         | AI tagging, summaries, embeddings, image generation                                  |
| `/api/cron/cleanup`          | 8x daily                | Dead URLs (soft-delete), non-NC, cancelled, duplicates                               |
| `/api/cron/dedup`            | Daily 4 AM ET           | AI semantic dedup of Top Events (score ≥15) over next 30 days                        |
| `/api/cron/email-digest`     | Daily 7 AM ET           | Send daily/weekly email digests to subscribers                                       |
| `/api/cron/top30-weekly`     | Fri 11 AM ET            | Weekly Top 30 email                                                                  |
| `/api/cron/top30-rank`       | Daily 08:45 UTC         | Rank the Meet people and Asheville weird lists head to head (AI)                     |
| `/api/cron/playlist`         | Sun 7 AM ET             | Rebuild the weekly Spotify playlist (`?dryRun=1` to preview)                         |
| `/api/cron/news-scrape`      | Every 3h at :40         | Local news: fetch sources + full text into `news_articles`                           |
| `/api/cron/news-ai`          | Every 3h at :55         | Local news: enrich, cluster into stories, Top + daily summary                        |
| `/api/cron/camps-refresh`    | Daily 08:15 UTC         | Camps: re-read due providers, re-extract changed ones, import, sync camp feed events |
| `/api/cron/food-trucks`      | 09:10, 15:10, 21:10 UTC | Food trucks: re-read every calendar into `food_truck_stops`                          |
| `/api/cron/food-truck-logos` | Mon 14:00 UTC           | Food trucks: add new or changed truck logos for the admins to approve                |
| `/api/cron/traffic-report`   | Mon 13:00 UTC           | Post to Slack when last week's visitors moved a lot                                  |
| `/api/cron/email-alerts`     | 11:30, 12:30 UTC        | Email alerts, and on Thursdays the weekly ones, the Thursday email and the Top 30    |

Every cron run (prod and local) is recorded in the `cron_job_runs` table (`job_name`, `status`, `duration_ms`, `result` stats). This is the only durable record — Vercel keeps runtime logs for only a day on this plan (Pro; an hour on Hobby), so console output is useless for after-the-fact auditing.

**Routine health check** (run every few days): `npm run cron:health` (or `npm run cron:health -- 7` for a 7-day window). It reports per-job run counts and cadence gaps (flagging missed runs), per-scrape inserted/updated counts, scraper failures with error text, "silent" scrapers returning 0 events on every run, stale sources, and AI enrichment coverage — ending in a `VERDICT` line. Exits non-zero when something needs attention.

The scrape job's `result` carries what that check reads: `inserted` / `updated` (genuinely new vs re-confirmed — `upserted` counts every row touched and is not a growth signal), `scrapers[]` (per-scraper `{name, ok, events, ms, error}`), `insertedBySource`, and `skippedSources`.

The cleanup job's dead-URL pass checks **every** source, not just Eventbrite,
but only events the scrapers have stopped confirming (`lastSeenAt` older than
24h) - anything seen more recently was just fetched successfully, so its URL is
alive by definition. That filter is what makes checking all sources affordable:
~56 candidates per run instead of ~844.

Only `404`/`410` counts as dead, and every one is re-checked with
`probeAsChrome` before being acted on. This is not belt-and-braces: Cloudflare's
challenge responses are not status-stable, and a blocked `HEAD` has been
observed returning `404` for a live page. A `403`/`429`/`5xx`/network error
means "unknown" and never removes anything. If more than 20% of a source's
checked events look dead at once (min 5 checked), that is a site change or an
outage rather than real removals, so the whole source is skipped for that run.

Dead events are **soft-deleted** (`deadAt`), never hard-deleted, and each one is
logged with its status, source, title and URL plus a ready-to-paste restore
statement. Every live-event query uses `liveEvent` from `lib/db/liveEvent.ts`
(not hidden, deduped or dead; `isLiveEvent` is the same rule for a loaded row),
so a new query gets all three and a new removal flag is added in one place.
Events whose title starts with "Cancelled" are soft-deleted the same way, so the
next scrape can't insert them again as live; non-NC events are still hard-deleted.

Rule-based dedup **merges before it removes** (`mergeFields` in
`lib/utils/deduplication.ts`). Which row wins (`chooseEventToKeep`) is unrelated
to which row has the best data. A venue's own site beats anyone's copy
(`OWN_SITE_SOURCES`; before 2026-12-21 Mountain Xpress often won on price), but it
may list no price or poster where the copy has one. So the
winner takes the longest description in the group, the highest engagement
counts, and a gap fill for `imageUrl` / `price` / `location` / `organizer` /
`zip` - gap fill only, never overwriting what the winner already has, since the
winner is the row we judged most trustworthy. `hasRealEventImage`
(`lib/utils/eventImages.ts`) is the canonical "does this row actually have a
poster" test: the static `/asheville-default.jpg` and a source's generic
group-cover artwork both count as no image, or a placeholder would block a real
poster forever.

`scripts/backfill-dedup-merges.ts` recovers what earlier dedup runs discarded
(dry run by default, `--apply` to write). It rematches on exact title + start
because dedup records no link from a removed row to its winner, so it recovers
only unambiguous cases. **Known gap:** the AI dedup path
(`/api/cron/dedup`) still merges nothing into the row it keeps (it has named that row
since 2026-12-21, but only its showtime check uses it). It accounted for 1 of 68 losses
measured on 2026-09-18, versus 62 from scrape and 27 from cleanup.

**Two showings on one day are not duplicates** (`isSeparateShowing` in
`lib/utils/deduplication.ts`, used by both the rules and the AI dedup, 2026-12-21).
Rows more than an hour apart are separate when one source lists both, when a
title says early, late or matinee and the other doesn't, or when the titles differ
and share fewer than two words outside the location. A row with no time
(`timeUnknown`, or midnight) is never separate on its hour. Otherwise rows at
one venue still merge across hours, because sources often have the wrong one.
Before this, any one shared word at a known venue was enough ("comedy" removed
three RAD Brewing shows). The cost is an occasional visible duplicate, when one
source has the wrong hour and a quite different title. One source's differently
titled rows at two addresses are also separate (`isElsewhere`: scavenger hunts in
three towns had been one event); two sources' aren't, since they often have a
venue's old and new address. And two places' events at
the same hour need more in common than the occasion (`OCCASION_WORDS`): "New
Year's Eve" alone had merged Wildwood Still's and Bargello's parties into Lookout
Brewing's, copying their description onto it.

A duplicate verdict is about a row's title and start time, so **the scrape
upsert clears `dedupedAt` when either changes**, and that run's dedup pass judges
the row again (removing it again if it still matches). Before 2026-11-04 a verdict
was permanent: a rescheduled event's copy moved to the new date while staying
removed, and the copy it lost to stayed live on the old date ("Mystery Spirit
ReMix", Nov 3). Dedup reads a snapshot and writes later, so every removal goes
through `lib/db/dedupWrites.ts`, which applies only to rows still live with the
title and start it judged (a rule-based group is skipped whole if its winner
changed). `scripts/restore-stranded-dedups.ts` (dry run by default, `--apply`)
finds removed rows that are still scraped and no longer match anything live; it
leaves AI-dedup removals alone, since rules can't re-check those, and lists live
rows that day with similar titles so the dry run can be read before `--apply
--skip <idPrefix,...>`. **Known gaps:** nothing wakes a removed row whose winner
dies, is hidden or goes stale while the row itself stays unchanged; and a row
the rules can't re-match (an AI removal, or a title like "Books & Babes" vs
"Books & Baddies") shows as a duplicate once its date changes, until the AI
dedup catches it (Top events only). On 2026-11-04 about half of the stuck rows
the audit found were such duplicates. A visible duplicate was judged better than
a missing event.

The verify job checks each eligible event once against its source page
(`lib/ai/eventVerification.ts`; `scripts/verify-event.ts <idPrefix> [--update]`
runs the same code on one event). Thin descriptions are queued first, soonest
first; events with a retry pending stay queued even once a scrape fills their
missing data. Policy, as of 2026-10-14:

- It only fills a description that is missing or under 50 chars, copying the
  page's wording. Before, the AI never saw the stored description and replaced
  full scraped ones with shorter paraphrases.
- **Hide** (`hidden`, permanent; restore with `hidden = false`) needs evidence on
  a page about this event: cancelled, postponed, or the date skipped/not listed.
- A missing, error, login-wall or unrelated page is **unverifiable**: stamped,
  nothing changed. Most of verify's old hides were this.
- A page that answers **404/410** (Jina's "Target URL returned error") is marked
  dead (`deadAt`) only when the scrapers have stopped listing the event for 24h
  (re-checked at write time), with the cleanup cron's 20% per-source cap (all
  404s / all pages judged for that source in the run). While the source still
  lists it, the event is retried with backoff instead. Verify reads pages through Jina,
  which gets past the Cloudflare blocks the cleanup cron's own probe can't, so it
  is the only dead-link check that works for Mountain Xpress.
- `UNVERIFIABLE_URL_PATTERN` (one regex used by both the SQL queue and JS) skips
  AVL Today's fallback URL (`avltoday.6amcity.com/events#<id>`), Facebook,
  Instagram and the retired county library calendar.
- Each result is written as soon as it is judged (dead marks wait for the
  breaker at the end), and every write is conditioned on the title/date that was
  checked and on each field it changes, so a scrape that changed the row mid-run
  wins (`stale`). Each event has a hard 150s limit (`MAX_EVENT_MS`; the OpenAI
  SDK's timeout doesn't cover the response body), and the run stops starting
  events early enough for the last one to finish inside `maxDuration`.
- **A title change in the scrape upsert means a different event on that URL**
  (MX reuses event URLs; shared AVL Today links rotate): the row takes the new
  listing's description, price and image, and drops the old event's AI
  enrichment (tags, summary, embedding, scores), verification state and
  `deadAt`, so everything is redone. `hidden` and `scoreOverride` stay (they may
  be manual moderation). Date-only changes don't count. An admin-edited title is
  compared as the source had it, and a new event on the URL clears every admin edit.
- **Admin edits** (event pages): admins get an Admin panel on each event's page to
  edit the title, venue or price, hide or show it (admins can still open a hidden
  event's page), upload a poster, or undo their edits, through `POST
/api/admin/events`. `events.edited_fields` (migration `drizzle/0028_event_edits.sql`,
  run on the live database by hand before deploying) maps each edited field to its
  value before the first edit, which Undo puts back (hiding has its own Show button, so Undo leaves it); the scrape upsert keeps an
  edited field as the admin left it (`unlessEdited`), and so do verify's updates and dedup's gap fills. Dedup never removes a row with edits (`softDeleteUnchanged`), so an edited row can show as a duplicate until Undo. A title change (edit or Undo) clears the AI summary and embedding so the AI cron redoes them, and the tags, from the new title. Fields: `lib/events/edits.ts`.
- Each run's `cron_job_runs.result.outcomes` lists every event it judged: id,
  `outcome` (kept / updated / hidden / dead / unverifiable / deferred / stale /
  write_failed), reason, confidence and, for updates, each field's `from`/`to`.

### Public APIs

| Route                        | Method   | Purpose                                                                    |
| ---------------------------- | -------- | -------------------------------------------------------------------------- |
| `/api/health`                | GET      | Health check (DB status, event count)                                      |
| `/api/webhooks/github`       | POST     | GitHub's pull request events: a merged PR's summary to Slack (signed)      |
| `/api/admin/me`              | GET      | Whether the viewer is an admin (account menu link; anyone may ask)         |
| `/api/chat`                  | POST     | AI conversational event discovery (rate limited)                           |
| `/api/camps/chat`            | POST     | AI camp finder for `/camps` (SSE, rate limited)                            |
| `/api/export/json`           | GET      | Public events API (`format=compact` for AI agents)                         |
| `/api/export/markdown`       | GET      | Markdown export (same filters as the JSON export)                          |
| `/openapi.json`              | GET      | OpenAPI 3.1 spec for the two exports                                       |
| `/api/events/submit`         | POST     | Submit event via form                                                      |
| `/api/events/submit-url`     | POST     | Submit event via URL                                                       |
| `/api/events/report`         | POST     | Report an event                                                            |
| `/api/events/top30`          | GET      | Deep Top 30 pool for one category (cached)                                 |
| `/api/curator/[slug]`        | GET      | Public curator profile data                                                |
| `/api/events/favorites`      | POST     | Fetch public event data for a list of event IDs                            |
| `/api/events/[id]/favorite`  | POST     | Increment/decrement an event's favorite count                              |
| `/api/events/[id]/track`     | GET      | Spotify track for a music event (matched once, then saved)                 |
| `/api/city-status`           | GET      | Live garage spaces + active water notices (header badges)                  |
| `/api/camps/[id]/reminder`   | GET      | Registration reminder .ics (`?audience=`, public default)                  |
| `/api/camps/[id]/view`       | POST     | Camp view beacon (popularity, 14 days)                                     |
| `/api/camps/feedback`        | POST     | Camp feedback to Slack (stores nothing)                                    |
| `/api/camps/dates`           | GET      | Camp sign-up dates as an iCalendar feed (`?id=` for one date)              |
| `/api/camps/calendar`        | POST/GET | Saved-camps calendar: create/update token, `.ics` feed                     |
| `/api/camps/export/markdown` | GET      | Every listed camp as compact Markdown for a parent's own AI (~106k tokens) |
| `/api/camps/export/json`     | GET      | Every listed camp as minified JSON (full detail)                           |
| `/api/camps/cards`           | GET      | Every camp's directory card, fetched by `/camps` (never cached)            |
| `/api/emails/signup`         | POST     | Sign an address up for emails, no account (sends the confirmation)         |
| `/api/emails/manage`         | POST     | See, confirm, change, stop, resume or delete, by private token             |
| `/api/emails/unsubscribe`    | POST     | One-click unsubscribe for mail apps (a GET only opens the manage page)     |

`/api/events/[id]/favorite` is intentionally anonymous — favoriting is
localStorage-driven with no sign-in required, so the endpoint only takes
`{ action: 'add' | 'remove' }` and adjusts `favoriteCount`. There is no DELETE
handler. It is rate limited per IP and, more tightly, per event per IP; the
count is still forgeable (see the deferred `favorites(eventId, anonId)` ledger).

`/api/events/top30?category=overall|weird|social` returns the unfiltered top 200
candidates for one Top 30 list, cached per Eastern date under the same `events` tag
as the pages, and for 5 minutes in shared caches, which can't know it's past midnight.
The Top 30 tab applies the user's filters client-side
(`lib/utils/eventFilterMatch.ts`, kept in step with `queryFilteredEvents`) and,
when fewer than 30 of the 50 SSR candidates survive, fetches this pool to fill
the list back up to 30. Ranks are positions in the unfiltered merged list, so a
filtered page reads 2, 12, 19 ... 98 rather than renumbering. The pool is
appended to the SSR candidates rather than swapped in, so a rank the visitor
has already seen never moves even if the two cache entries were filled at
different moments. A card reads "12." only while every rank on the page equals
its position; once a filter skips ranks, and always in the By time view, it
reads "Rank #40" instead, and a note under the controls says the filters apply
and the ranks count every event. By time groups each event under the Eastern
day of its first showing that passes the date filter, not its first start date.

### Authenticated APIs (require Supabase Auth)

| Route                        | Method      | Purpose                                        |
| ---------------------------- | ----------- | ---------------------------------------------- |
| `/api/preferences`           | GET/POST    | Sync user preferences                          |
| `/api/curate`                | POST/DELETE | Add/remove curated events                      |
| `/api/curator/settings`      | GET/POST    | Curator profile settings                       |
| `/api/email-digest/settings` | GET/POST    | Email digest preferences                       |
| `/api/posters/upload`        | POST        | Upload a poster photo (multipart, 20/day/user) |
| `/api/plan/sign`             | POST/DELETE | Sign/edit or remove your `/plan` signature     |

### Admin APIs (require an admin)

| Route                         | Method | Purpose                                                  |
| ----------------------------- | ------ | -------------------------------------------------------- |
| `/api/admin/event/score`      | POST   | Set/clear event score overrides                          |
| `/api/admin/curator/verify`   | POST   | Verify a curator profile                                 |
| `/api/posters/[id]/moderate`  | POST   | Approve or deny a poster upload                          |
| `/api/admin/plan-signatures`  | POST   | Approve/reject a public `/plan` signature                |
| `/api/admin/camps`            | POST   | Confirm (at a card hash; 409 if changed), hide, fix, pin |
| `/api/admin/events`           | POST   | Edit, hide/show, poster or undo edits on one event       |
| `/api/admin/season-picks`     | POST   | Hand edits to a holiday page                             |
| `/api/admin/seasons`          | POST   | A season's dates and banner, or reset to the defaults    |
| `/api/admin/food-truck-logos` | POST   | Approve or reject a food truck logo                      |
| `/api/admin/emails`           | POST   | Drop or restore a Thursday pick, or send yourself a test |

There is one admin level: everyone listed in `SUPER_ADMIN` (comma-separated user
IDs; `isAdmin` in `lib/utils/admin.ts`) gets every admin tool.
`events.score_override` holds the ids of the admins and curators who adjusted a score and the
admins' notes, so only admins get it: the list queries leave the column out (`score` already
counts it), and the event page passes it through `visibleOverride`.
Poster moderation guard is the canonical one: `getUser()` → 401, then
`isAdmin(user.id)` → 403. Both actions accept `pending_review` **or**
`published` uploads — approve re-runs promotion (the retry path), deny is a
takedown that deletes the public image, clears `publicImageUrl`, and hides
linked events. Deny only hides events from `outcome='created'` extractions whose
`source` is still `POSTER`; `matched_existing` rows point at real scraped
listings and are never touched.

### Auth Routes

| Route            | Purpose                |
| ---------------- | ---------------------- |
| `/auth/callback` | OAuth callback handler |
| `/auth/confirm`  | Email confirmation     |
| `/auth/signout`  | Sign out               |

---

## Scrapers

| Source              | File                   | Method                                     | Notes                                                                                                  |
| ------------------- | ---------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| AVL_TODAY           | `avltoday.ts`          | CitySpark API                              | POST to portal.cityspark.com                                                                           |
| EVENTBRITE          | `eventbrite.ts`        | HTML + API                                 | Browse page scrape + API details                                                                       |
| MEETUP              | `meetup.ts`            | GraphQL                                    | Public API, location-based                                                                             |
| FACEBOOK            | `facebook.ts`          | Browser automation                         | Disabled on Vercel (requires Playwright)                                                               |
| HARRAHS             | `harrahs.ts`           | Ticketmaster API + HTML                    | Harrah's Cherokee Center                                                                               |
| ORANGE_PEEL         | `orangepeel.ts`        | Ticketmaster API + JSON-LD                 | The Orange Peel venue                                                                                  |
| GREY_EAGLE          | `greyeagle.ts`         | JSON-LD                                    | Grey Eagle Taqueria                                                                                    |
| LIVE_MUSIC_AVL      | `livemusicavl.ts`      | Tribe REST API                             | Select venues only; runs refused by the host's browser check (403) fail, and a later one catches up    |
| EXPLORE_ASHEVILLE   | `exploreasheville.ts`  | Public API                                 | Tourism board events                                                                                   |
| MISFIT_IMPROV       | `misfitimprov.ts`      | Crowdwork API                              | Improv comedy shows                                                                                    |
| UDHARMA             | `udharma.ts`           | Squarespace API                            | Meditation/yoga events                                                                                 |
| NC_STAGE            | `ncstage.ts`           | ThunderTix                                 | NC Stage Company theater                                                                               |
| STORY_PARLOR        | `storyparlor.ts`       | Squarespace JSON-LD                        | Storytelling events                                                                                    |
| LIBRARY             | `library.ts`           | LibraryMarket / LibCal / WhoFi JSON + iCal | 7 library systems within ~45 min; branch→address map per system; organizer = branch                    |
| CITY_OF_ASHEVILLE   | `cityofasheville.ts`   | Tribe REST + event pages                   | Council + ~35 boards; virtual → "Remote meeting"                                                       |
| BUNCOMBE_COUNTY     | `buncombecounty.ts`    | CivicPlus ICS (catID allowlist)            | Boards, elections, county parks, markets; early voting = 1 rolling event                               |
| ASHEVILLE_PARKS_REC | `ashevilleparksrec.ts` | WebTrac HTML via `fetchAsChrome`           | City Parks & Rec classes/camps/center programs; one event per activity at its next session; local-only |
| BOUNTIFUL_CITIES    | `bountifulcities.ts`   | Google Calendar ICS                        | No-cost Share Markets, garden workdays, workshops, plant sales; next 60 days                           |
| VENUE_CALENDAR      | `venueCalendars.ts`    | Each venue's own calendar, 20 formats      | 69 venues, one entry each in `VENUES`; next 90 days; 9 are local-only                                  |

- **LIBRARY** and **BOUNTIFUL_CITIES** rows are never auto-deduped against a row at a different (or unknown) location (`isMultiSiteLocationConflict` in `lib/utils/deduplication.ts`): every branch runs "Baby Story Time" at the same hour (and Bountiful Cities runs garden workdays at several schools), and venue matching would otherwise merge them.
- **BOUNTIFUL_CITIES** reads the public Google Calendar embedded at bountifulcities.org/calendar and expands its recurring series itself (cancelled and moved dates applied). Every event links to that one calendar page, so the URL fragment is the identity: the UID for a one-off, UID + the series' own date for a recurring one, which a moved date keeps. Entries with no place, all-day entries and titles that read as private (rentals, staff days, booked school or company groups, meetings) are skipped; that title filter is a word list checked against the calendar's history, not a guarantee.
- **VENUE_CALENDAR** (2026-12-18, widened 2026-12-20) reads venues' calendars from their own sites: add one with an entry in `VENUES`, whose `format` says how to read it (the header of `venueCalendars.ts` lists the formats, and the venues left out with the reason). `venueFormats.ts` holds the readers: page text in, events out, no network, tested on small samples. Each venue is its own entry in the scrape job, so one that breaks fails alone and is named in `result.scrapers`. A failed or unrecognizable page throws; a readable but empty calendar is 0 events. Closures, food trucks, members' and private entries are dropped by a title word list (`NOT_AN_EVENT`), and mostly unrelated calendars (the JCC, Tryon International) keep only titles or categories matching `only`; `except` drops a venue's own regulars (drink specials). `only` also splits one feed between a business's taprooms (Hi-Wire, Appalachian Mountain Brewery, The Whale). A venue with `localOnly` refuses Vercel's servers (VOWL, DSSOLVR, Souther Williams, Big Pillow, both Whales, Green River Eddy's, RAD Brewing, Copper Penny Grill: 403 on every Vercel run) and is read only by the nightly run on Matt's PC. Sites that refuse plain requests from there too are left out, not worked around. A cancelled or postponed entry is stored as "Cancelled: ..." so the cleanup job removes its row. When two sources list one URL in a run, the scrape job saves only the later source's copy, since each title change wipes the row's AI work and admin edits; a venue's calendar also takes over a row another source stored for its page, and no other source updates it after that (`upsertScrapedEvent`). Known gaps: all-day entries are skipped, a multi-day listing shows only on its first day, and an entry deleted from a calendar (not renamed) keeps its row until its page 404s. Wine Down on Main is parsed from its page, which gives dates without a year. In dedup (`isVenueCalendarConflict`), two of these rows merge only when venue and title are the same, another source's row can't match one on a different street, nor on the venue's own name alone, and the venue's row always wins over a copy. These rows are matched before the others, so two copies of different shows can't merge with each other first. A copy merges only if `KNOWN_VENUES` (`lib/utils/venues.ts`) knows the names the other sources use, so add a new venue there when they list it too. The other 60 work from Vercel (checked 2026-12-21). Found by comparing with avl.live, whose terms ask sites not to copy its listings: read the venues, not avl.live.
- **BUNCOMBE_COUNTY** (and the Buncombe County news source) fetch everything from the CivicPlus default host `nc-buncombecounty.civicplus.com`: since ~2026-10-05 Cloudflare 403s every request to `www.buncombenc.gov` except a real, headed Chrome, from Vercel and locally alike. Stored URLs stay on www. On that host an unpublished event page returns 404 or redirects to `PublicLogin.aspx`; the scraper and the cleanup cron's dead-URL pass (`buncombeCountyPageStatus`) treat both as gone.
- **Remote meetings**: feed queries in `lib/db/queries/events.ts` hide locations matching `%online%` / `%virtual%`, which is why virtual city meetings use the location "Remote meeting".
- **AVL_TODAY** listings often link to a venue or organizer page, not the event, and `url` is a row's identity, so listings sharing a link share a row. The scraper keeps each URL's soonest listing (`soonestPerUrl`; before 2026-10-14 the last one in feed order won, so a daily event showed only on its furthest date). **Known gap:** different events sharing a link still collapse into one row; fixing that needs a new identity scheme plus a migration of the existing shared rows (a first attempt that gave them per-event URLs left the old polluted rows winning dedup). Listings from the retired county library calendar (`buncombecounty.org/.../library/...trumbaEmbed`) are dropped: LIBRARY reads the current one.
- **EXPLORE_ASHEVILLE**'s listing API has no descriptions, so the scraper reads each event page's `og:description` once (up to 150 pages / 90s a run, reusing descriptions already in the DB for the same page and title; when more pages are missing than that, the window rotates each run so failing pages can't hog it). Detail pages are untested from Vercel; if they fail there, descriptions just stay empty (see the `Descriptions:` log line).
- **Facebook images**: Facebook's image links (`fbcdn.net`) stop working about 4 days after they're scraped. Every scrape run copies up to 100 upcoming live events' unexpired links into the `event-images` bucket (`facebook/<event id>.jpg`, `lib/events/facebookImages.ts`; `result.facebookImages`), and the upsert keeps that copy over a fresh Facebook link unless a new event takes the URL. An expired link waits for the next Facebook scrape to bring a fresh one. `cron:health` shows each run's copies and flags runs where copying errors or mostly fails.
- **Rolling events**: the scrape upsert updates `startDate` on conflict but does **not** write `recurringType` / `recurringEndDate`, and only replaces a description with a longer one. Early voting and Parks & Rec activities therefore re-upsert the same `url` with the next upcoming date each run.

---

## AI Integration

### Models

All text AI runs on the Claude API since 2026-12-13 (Matt: Azure had been
answering 401 for every key, on his PC and in production, for about two weeks).
There is one client, `getClaudeClient()` in `lib/ai/provider-clients.ts`, on
`@anthropic-ai/sdk`. It reads `CLAUDE_API_KEY` (`ANTHROPIC_API_KEY` works too) and
calls **`claude-sonnet-5-5`** unless `CLAUDE_MODEL` names another model. Nothing
calls Azure any more.

- **One helper**: `claudeChatCompletion(system, user, options)` (streamed, its
  own retries, the system prompt marked for caching). Each attempt has a deadline
  for the whole reply (`withClaudeDeadline`): the SDK's `timeout` stops counting
  once a stream opens. The chats
  (`lib/ai/chat/model.ts`) and the camps extraction (`lib/camps/responses.ts`)
  call the client themselves because they use tools.
- **Thinking can't be turned off** on Sonnet 5.5, and `temperature` isn't
  accepted. `effort` is the only control: the helper's default is `low`
  (tagging, scoring, news, playlist, the chats); verify, AI dedup, `tag-holiday`
  and the camps extraction use `medium`; the Top 30 ranking uses `high`. At
  `low` and `medium` the model usually skips thinking on these prompts.
  Thinking counts toward `max_tokens`, so the caps are generous.
- **JSON**: Claude has no JSON mode. `jsonMode` adds an instruction, callers
  parse with `parseJsonFromModel`, and a reply that doesn't parse is asked for
  once more, as one of the call's attempts (the first Top 30 run returned a list
  with a stray quote in it; the news step allows one attempt, so it never re-asks).
  `jsonSchema` holds the reply to a schema (structured outputs); only the Top 30
  ranking uses it. A schema may have at most 16 nullable fields, which rules it
  out for the chat tools and the camps extraction (see those sections).
- **A tool call can't be forced** (`tool_choice` any/tool is a 400), so the
  chats ask again once when a planning step that needs a tool returns none, and
  fail over to OpenRouter (which can be forced) if the second reply has none either.
- **Refusals**: a declined request ends with `stop_reason: 'refusal'` and no
  text. Every call opts into Anthropic's server-side fallback
  (`CLAUDE_REFUSAL_FALLBACK`). A refusal that stands is treated as the old
  content-filter block was: tagging records a permanent failure, scoring falls
  back to 5/30, the news step marks the article `content_filter`.
- **An outage is not a verdict**: when Claude can't be reached (the key, the
  bill, throttling, a 5xx, a timeout: `isModelUnavailableError`), the AI cron
  stops scoring for that run and leaves those events unscored, where it used to
  give each a permanent 5/30. Tagging backs off (minutes for a transient error,
  6h to 7d for a rejected key), and a news run stops on a rejected key or bill.
- **Half an emoji is a 400**: `text.slice(0, 500)` can cut an emoji in two, and
  Claude rejects a request holding one half ("The request body is not valid
  JSON"; Azure took it). The client's `fetch` replaces a lone half with U+FFFD in
  every request body (`wellFormedJsonBody`), so callers can keep slicing.
- `CLAUDE_LOG_USAGE=1` prints each helper call's token counts.
- Sonnet 5.5 is $2 per million input tokens ($0.10 read from the cache) and $10
  per million output. Measured 2026-12-13: tagging about $0.002 an event and
  scoring about $0.005, a news article about $0.005, a verify about $0.006, a
  Top 30 run (both lists) about $0.10, the daily AI dedup run about $0.25, a
  camps extraction about $0.07 a provider at `low` (it is `medium` since 2026-12-23, about half as much again).

Gemini handles poster vision (`gemini-3.7-flash`, `GEMINI_VISION_MODEL`),
embeddings, and the matching résumé parser (`gemini-2.5-flash`, the only
remaining `getModel()` caller).

### Tags + Summary (`lib/ai/tagAndSummarize.ts`)

- **Model**: Claude, one JSON call per event
- **Input**: Event title, description, location, organizer, date
- **Output**: 1-4 official tags from `lib/config/tagCategories.ts`, up to 5 custom tags, and a 1-2 sentence summary for semantic search
- **Categories**: Entertainment, Food & Drink, Activities, Audience/Social, Other
- **Only what the listing says** (2026-12-23): the prompt used to ask for vivid detail either way, so an event with no description got one guessed from its title (a band called Breakfast for Dinner became "classic breakfast dishes with wine"). Now the model is told when there is no description, gets the source, and writes one plain sentence ("Live music at a wine bar."). The summary is never left empty: embeddings and scoring need one. When a first description arrives later (a scrape, the verify job, or a dedup merge), the summary and embedding are cleared so both are made again, and the cron redoes the tags with them (holiday tags stay, and camps keep their own). An event starting within 4 hours keeps what it has, since the AI cron might not reach it again (`lib/db/redoSummary.ts`). A description of only spaces and line breaks counts as none. `npx tsx scripts/ai/redo-bare-summaries.ts [--limit N] [--after <id>] [--apply]` rewrites older summaries of upcoming events without a description. It is a dry run by default, but a dry run makes the same Claude calls. A row whose summary or embedding fails stays as it was (exit code 1). It leaves scores alone and prints the commands that continue with the next batch and redo the scores.
- **Online-only events are hidden** (Matt, 2026-11-18: AVL GO lists in-person events only). The same call returns `onlineOnly` (Zoom, webinars, virtual classes; not hybrid, not a venue showing a livestream), and the AI cron sets `hidden` on those, listing them in the run's `result.hiddenOnline`. Restore with `hidden = false`. `ONLINE_ALLOWED_SOURCES` (City of Asheville, Buncombe County) are exempt, so remote public meetings stay. `npx tsx scripts/hide-online-events.ts [--apply]` judges already-tagged upcoming events that mention being online (2026-11-18: 42 of 144 hidden). The feed queries' `%online%` / `%virtual%` location filter is still there but no longer the only guard: a Zoom speed-dating Meetup with a map code for a location had reached #5 in the social Top 30.

### Scoring (`lib/ai/scoring.ts`)

- **Model**: Claude
- **Output**: rarity / unique / magnitude (0-10 each, total 0-30) plus Asheville-weird and social (1-10), using 20 similar events as context
- **Group outings and watch parties** score as the small get-together they are, not as the attraction they visit or show (the prompt's "WHAT IS THIS LISTING ACTUALLY FOR?" section, 2026-11-18). Before that a seniors Meetup's trip to the Gingerbread competition scored 23 and a bar's livestream of an out-of-town concert was #4 overall. The scorer reads the first 1,500 chars of the description (was 300), because such listings describe the attraction first and say "join us" later.
- The AI cron scores only events with no score, so a prompt change reaches existing rows only through `npx tsx scripts/ai/rescore-events.ts <idPrefix...> [--apply]` (dry run by default, prints old -> new). It leaves scores an admin or a curator adjusted alone, and gives daily and weekly events the cron's fixed score (`recurringScore`).

### Top 30 head-to-head ranking (`lib/top30/headToHead.ts`)

The overall Top 30 is the score. The "Meet people" and "Asheville weird" lists are ranked
by a daily pass instead (Matt, 2026-11-18), because each event's 1-10 social or weird
score is given to it alone and leaves most of a list tied: 90 events sat at social 8, the
tie was broken by overall score, and the list was mostly the biggest club nights.

- **Candidates**: the 120 best by the list's own score among Top 30 events (next 30 days)
  with an overall score of 13 or more. The floor keeps out thin listings (a 9/30 dinner
  meetup); past it, size and fame count for nothing (a 12-player pickleball night is a
  great social event). A multi-day run is one candidate, and of a weekly event's dates
  only the soonest is ranked.
- **One Claude call per list** (`effort: 'high'`, 2-10s, the reply held to a JSON schema) reads the candidates
  side by side and returns the best 50 in order. They are saved to `top30_ranks`; events
  it left out, and events scored since the last run, follow in the old score order.
- **Stability**: the AI sees each candidate's place in the saved list and is told to keep
  that order unless it has a reason, so a rerun moves events a few places at most.
  Without that, two runs disagree a good deal (one event went from #3 to #18).
- `npx tsx scripts/ai/rank-top30.ts [social|weird] [--fresh] [--apply]` runs it by hand
  (dry run by default). Use `--fresh` after changing the prompt: it ignores the saved order.
- The list briefs (what "meet people" and "weird" mean) are `LIST_BRIEF` in that file.

### Images

AI image generation is not wired up. The AI cron's "Images Pass" batch-applies the
static `/asheville-default.jpg` placeholder to events with no image.

### Embeddings (`lib/ai/embedding.ts`)

- **Model**: `gemini-embedding-001`
- **Dimensions**: 1536
- **Input**: `"${title}: ${aiSummary}"`
- **Used for**: Semantic search, similarity matching

### AI Deduplication (`lib/ai/aiDeduplication.ts`)

- **Model**: Claude (`effort: 'medium'`)
- **Purpose**: Catch semantic duplicates rule-based dedup misses
- **Process**: Groups events by date, asks AI which listing of each duplicate to keep and which to remove. `checkGroups` then drops what the rules know is wrong: a removal at another showtime than the kept row or another removal, one at another known venue, a poster kept over a real listing, a keeper another group removes

### AI Chat (`app/api/chat/route.ts`)

- **Primary**: Claude (validated function tools + streamed answers). The runners keep their messages in Chat Completions form, which OpenRouter takes as is; `lib/ai/chat/model.ts` converts them and the tools for Claude on each call. Claude gets the tool schemas without `strict` (strict mode allows 16 nullable parameters and the search tools have more), and the tool sessions validate every argument themselves, as they always did.
- **Fallback**: OpenRouter (DeepSeek V4.1 Flash, `deepseek/deepseek-v4.1-flash`, overridable with `OPENROUTER_CHAT_MODEL`); the camps chat shares it
- **Tools** (`lib/ai/chat/`): `search_events`, `get_search_filters`, `get_event_details`. Search combines literal keywords (all/any/exclusions), dates, weekdays, time, budget, tags, cities/ZIPs, venues and organizers. All upcoming dates are searchable; no two-week default horizon.
- **State**: The modal sends feed filters and the saved search/cursor: the first validated search of each turn (later ones in the turn are alternatives, which DeepSeek in particular runs after an empty result; `nextPage` on that first search moves it on). Null tool fields retain filters; empty strings/arrays clear them; `nextPage` continues the saved search. Search pages contain at most 50 results and expose `hasMore`, not an approximate total.
- **Validation**: `npm run test:chat` runs offline regressions; `npx tsx scripts/test-chat.ts --live` adds read-only database and Claude smoke tests; add `--openrouter` to test the fallback.

### Camps AI Chat (`app/api/camps/chat/route.ts`)

"Ask AI" on `/camps` (plan: `docs/camps/06-ai-chat-plan.md`): parents describe what they need, with no sign-in or kid profile, and the assistant searches the stored camp facts and links to `/camps/<slug>` and each camp's own site. It books nothing, reads no website and writes nothing, except that a "Camp website" click on a chat card counts a camp view, as on the directory cards.

- **Endpoint**: `POST /api/camps/chat` with `{messages, directory, lastSearch}`: 1-40 user/assistant messages (the last one the user's), 4,000 chars each and 32,000 in all, in a body of at most 128 KiB counted as it is read (413). `directory` is the directory's URL filters (CampDirectory's `listKey`), read by `lib/camps/chat/context.ts` (client-safe; the modal shows the same lines). The reply is the events chat's SSE format plus one `campResults` frame (`CampTurnEvidence`) right before the answer tokens, so a provider that failed first never shows its cards. Providers as in the events chat: Claude, then OpenRouter, switching only before any token. `maxDuration` 300 with a 240s abort; Stop or a disconnect ends the model work.
- **Tools** (`lib/camps/chat/tools.ts`, strict schemas, which only OpenRouter gets as strict): `search_camps`, complete and stateless (null clears a filter and never inherits; 20 a page with exact candidate totals), and `get_camp_details` (1-3 slugs or `/camps/<slug>` links). The loop (`lib/camps/chat/runner.ts`) allows 4 planning rounds and 6 executed calls a turn, answers every tool call (budget errors past 6) and streams one tools-free answer. The model reads each result without ids, slugs, display-only fields or empty values (`forModel`; a 20-camp page is about 6-9k tokens), while the browser's cards get it whole. The first successful search of a turn is the follow-up state the browser sends back as `lastSearch`; later searches are alternatives, and a details-only turn keeps the previous one.
- **Data**: every camp `queryCamps()` lists, indexed in memory per server instance (a 10-minute memo keyed by the Eastern date; `camps` tag invalidation doesn't clear it, so an admin edit can take 10 minutes to reach the chat). The rate limits are per instance too, 1 per 2s and 60 an hour per IP: a brake, not a spending cap.
- **Registration**: answers and cards use the public registration line (`registrationLine`'s default); the `registration` filter is the directory's status (the earliest opening for the public, members, returning campers, residents or early birds; "open" includes "opened", which is history). Opening dates keep their audience, summer, precision, wording and "unconfirmed".
- **Historical and unknown facts**: a 2026 schedule matches a 2027 week through `inTargetSeason` and says so ("based on its 2026 schedule"); registration, prices and availability are never projected. A camp missing dates, hours, price or location fails that filter unless `includeUnknown` names it (flagged; it never rescues a known failure). A missing price is never free; may-fit eligibility, conditional prices and case-by-case support keep their caveats, and every answer ends by telling parents to confirm with the camp.
- **Tests**: `npm run test:camps-chat` runs the search suite, then the runtime's offline checks (fake models and sessions, no database or model); `npm run test:camps-chat -- --live` adds read-only database and Claude smoke tests through the route, and `-- --live --openrouter` tests the fallback alone.

---

## Environment Variables

```bash
# ===========================================
# REQUIRED
# ===========================================

# PostgreSQL connection string (Supabase)
# Use the "Connection Pooler" URL from Supabase Dashboard -> Settings -> Database
DATABASE_URL=postgresql://postgres.[project-ref]:[password]@aws-0-[region].pooler.supabase.com:6543/postgres

# ===========================================
# OPTIONAL - Cron Jobs
# ===========================================

# Secret for authenticating cron endpoint calls (min 16 chars)
CRON_SECRET=your-random-secret-here

# ===========================================
# OPTIONAL - AI Features (Google Gemini)
# ===========================================

# Google Gemini API key - enables embeddings and poster reading
GEMINI_API_KEY=
GEMINI_IMAGE_MODEL=gemini-2.5-flash-image
GEMINI_VISION_MODEL=gemini-3.7-flash   # poster extraction

# ===========================================
# OPTIONAL - AI Features (Claude API)
# ===========================================

# Claude - enables tags, summaries, scores, verify, AI dedup, news, playlist,
# camps extraction and both chats. The AZURE_OPENAI_* variables are no longer read.
CLAUDE_API_KEY=              # or ANTHROPIC_API_KEY
CLAUDE_MODEL=                # default: claude-sonnet-5-5
REDDIT_CLIENT_ID=            # news: Reddit personal-use script app
REDDIT_CLIENT_SECRET=
REDDIT_USERNAME=
REDDIT_PASSWORD=             # quote it if it contains #

# ===========================================
# OPTIONAL - AI Chat (OpenRouter fallback)
# ===========================================

OPENROUTER_API_KEY=
OPENROUTER_CHAT_MODEL=       # default: deepseek/deepseek-v4.1-flash

# ===========================================
# OPTIONAL - Supabase Auth
# ===========================================

NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

# Google OAuth Client ID
NEXT_PUBLIC_GOOGLE_CLIENT_ID=

# Admins: comma-separated Supabase auth user IDs, each of whom gets every admin
# tool (lib/utils/admin.ts). Server-only - never exposed to the client.
SUPER_ADMIN=

# ===========================================
# OPTIONAL - Notifications
# ===========================================

SLACK_WEBHOOK=

# ===========================================
# OPTIONAL - Email Digests (Postmark)
# ===========================================

# Postmark API - enables daily/weekly email digests
POSTMARK_API_KEY=
POSTMARK_FROM_EMAIL=hello@avlgo.com

# Email alerts without an account. The postal address for the foot of those emails; while
# it's empty no sign-up box shows and nothing sends. Changes take effect on the next deploy.
EMAIL_POSTAL_ADDRESS=
THURSDAY_EMAIL_ENABLED=false   # offer and send the Thursday email too
POSTMARK_BROADCAST_STREAM=     # a Postmark stream of their own (default: outbound, as every email)
EMAIL_OUTBOX_DIR=              # local only: write alert emails here instead of sending

# ===========================================
# OPTIONAL - Facebook Scraping (Advanced)
# ===========================================
# Requires browser automation, won't work on Vercel

FB_ENABLED=false
FB_C_USER=
FB_XS=
# ... (see .env.example for full list)
```

---

## Key Features

### Authentication

- Supabase Auth with Google OAuth
- `AuthProvider` component wraps app
- `UserMenu` component for account actions
- Server-side session validation
- Without `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` the site runs signed out (`isAuthConfigured()`; the server client is a signed-out stand-in) instead of crashing. `npm run db:setup-local` fills both, and the Google client ID, from avlgo.com's public scripts

### User Preferences Sync

- Preferences stored in localStorage (offline-first)
- Synced to `userPreferences` table when authenticated
- Includes: blocked hosts, blocked keywords, hidden events, favorites
- Every sync is a three-way merge (`usePreferenceSync`): each device keeps the
  lists as it last synced them (`preferenceSyncBase:<userId>` in localStorage),
  applies only what it added or removed since onto the server copy, and saves
  the result. A plain union let a stale device put back favorites another device
  had cleared. A device with no base yet (first sign-in there) still unions, which
  is how signed-out favorites join the account.

### Curator Profiles

- Users can create public profiles at `/u/[slug]`
- Curate events with optional notes (280 char max)
- Profile includes display name and bio (500 char max)

### Semantic Search

- Events get AI summaries and embeddings
- Similarity search (`lib/db/similaritySearch.ts`) is an exact scan, not an index lookup: it reads the upcoming rows (about 4,700 with embeddings) through the `startDate` index, compares every one, keeps those above a similarity floor and sorts them. About 60-65 ms with no disk reads
- Used by the "similar events" on event pages, the scorer's 20 similar events, personalization and poster-to-event matching (`findSimilarByEmbedding` scans the date window its caller passes, and every embedded row when given none). The AI chat does not use it: its search is keywords and filters
- **There is no vector index, and adding one back needs measuring first.** `events_embedding_idx` (HNSW) was dropped by `drizzle/0031_drop_events_embedding_idx.sql`: 366 MB of a 1 GB database on an instance with 256 MB of `shared_buffers`, scanned only by hand-run tests, and maintained on every embedding write (48 ms and 100 kB of WAL each). Using it for similar events was measured on 2026-11-20: it needs pgvector's iterative scan to get past the 9 in 10 rows that are past events, and across 100 different events ran a median of about 600 ms with about 1,500 disk reads each, because the index doesn't fit in memory. The migration has the statement that recreates it

### Event Submission

- Public form at `/api/events/submit`
- URL-based submission at `/api/events/submit-url`
- Events go to `submittedEvents` table for review

### Poster Uploads

- Signed-in users upload a flyer photo from `/posters`; `POST /api/posters/upload` runs the whole pipeline inline (sharp normalize → sha256 duplicate check → Gemini vision extraction → publish or flag → event promotion)
- Images land in the **private** `poster-uploads` bucket first. Only a safe (or admin-approved) upload is copied to the public `event-images` bucket at `posters/{uploadId}.jpg`; flagged images are rendered in the admin queue via 1h signed URLs
- Public feed at `/posters` (newest 30 published uploads), rendered as a full-width masonry "poster wall": CSS multi-column tiles showing nothing but the image, each with a seeded tilt and tape (see `lib/posters/posterDisplay.ts` — all jitter is derived from the upload id via FNV-1a, never `Math.random`, or SSR and the client draw different walls). Tapping a tile opens a fullscreen lightbox with the poster and its extracted events underneath. Poster events link back with `https://avlgo.com/posters?p={extractionId}`, which opens that poster directly
- The wall's CSS deliberately avoids blend modes, backdrop filters and CSS filters — each one promotes every tile to its own composited layer and repaints it on scroll. Tiles carry no transform (the tilt is on the inner `.poster-paper`) so they open no stacking context, which is what lets a tape strip paint over the neighbouring column
- Moderation queue at `/admin/posters` (admins only, unlisted — no nav link): flagged uploads oldest-first plus recent failures
- A denied upload's public image is deleted and its created events are hidden; hidden events 404 on `/events/[slug]` and are excluded from similar-event recommendations

### Weekly Spotify Playlist

Ported from the standalone avlgo-playlist script. `/api/cron/playlist` (`lib/playlist/run.ts`) takes the top 25 music events by score in the next 8 days (`isMusicEvent`: music-only venues, or music tags), asks Claude (one call for all the titles) for each title's headliner or a skip reason, finds that artist's most popular Spotify track (an explicit track link in the listing wins), keeps one track per artist, and replaces the playlist sorted by date. Matches are saved to `event_tracks` as they're found, so a Spotify 429 stops the run before the playlist changes and the next run resumes. A run that fails or matches nothing posts to Slack (`SLACK_WEBHOOK`), since the playlist then keeps last week's songs. Sold-out flags come from the Orange Peel / Grey Eagle schedule pages and, with `EVENTBRITE_API_TOKEN`, Eventbrite.

Event pages show the same match: `EventSpotifyPlayer` asks `/api/events/[id]/track` after the page loads (never during render, so crawlers rarely trigger a match), which returns the saved `event_tracks` row or matches that one event via `matchEvents` and saves it; it also sends a PostHog `spotify_play` when the song starts. Rate limited per IP, and site-wide to 200 new matches a day (counted from `event_tracks.checked_at`, since the per-IP limit lives in each server's memory); past that it serves saved matches only. When the AI lookup fails there it saves and searches nothing (the weekly job instead searches the raw title, unsaved), so the next visit retries. Music event cards get a Listen button (`CardSongButton`) that makes the same request only when tapped and opens an 80px player under the card's actions.

Needs `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `SPOTIFY_PLAYLIST_ID` and `SPOTIFY_REFRESH_TOKEN`, the last from `npm run playlist:login`, signed in as the playlist's owner. That sign-in lasts 6 months (Spotify's rule; refreshing doesn't extend it): when Spotify refuses it, the site posts to Slack at most once a day, recorded as a failed `spotify-login` row in `cron_job_runs`. If Spotify ever issues a new refresh token the run logs a warning; that value replaces the env var. `npm run playlist:local` previews against `DATABASE_URL`; `-- --apply` updates the real playlist.

### Holiday pages (`app/(holidays)/`)

Each holiday page (`/halloween`, `/thanksgiving`, `/christmas`, `/new-years`) is its season in `lib/seasons.ts` (dates, banner) plus an entry in `lib/holidays/config.ts`: its tag, title words, the tagging prompt's rule for it, its big days (the wall) and an optional score cutoff. `loadHolidayPage` (`lib/holidays/page.ts`) builds what every page shows (the wall, a few cards a day before and after it, the admins' `season_picks` edits); each page draws its own look, from the shared parts in `components/holidays/`. A new holiday's events only appear once tagged: run `npx tsx scripts/tag-holiday.ts <key> --apply` (needs `CLAUDE_API_KEY`) when its season opens, since events enriched before then lack the tag. Thanksgiving (Nov 9-30, wall on Thanksgiving Day, Top Events only) is a restaurant menu; its turkey screams when tapped. Both pages open an event's popup card (`components/holidays/EventPopup.tsx`) in place of its page. Christmas (Dec 1-25, Top Events only) is an advent calendar, one door per day, with its wall on the Friday to Sunday before Christmas Day (`christmasWeekend`), which has the month's most Christmas events: Christmas Eve and Day themselves list almost none. Doors open with a sleigh-bell clip (`public/christmas/`, CC0) and the browser remembers which were opened; an event opens a popup card, with its page still the link. The record player's three sounds stream from Pixabay and BigSoundBank (licensed for this, only needed for the season); its winter ambience and a tap on the tree make it snow, and the snow piles on `[data-snow-surface]` elements. While Christmas runs, Santa's sleigh crosses the header on every page every minute or two (`SeasonalFlyby`; admins get a Send Santa button on the page). New Year's (Dec 26 - Jan 1, across the new year, so `holidayLastDay` and `holidayWall` work from the year the run started) counts down to midnight, with New Year's Eve as its wall; tapping its spinning disco ball starts a disco track with confetti falling until it ends.

### Halloween page (`/halloween`)

Halloween-season events (`lib/holidays/events.ts`: events with the `Halloween` tag, plus title words for events the AI hasn't tagged yet; in-person only, like the feed) from today through Oct 31 ET. The tagging prompt adds `Halloween` to Halloween-themed events as they're enriched, and `npx tsx scripts/tag-holiday.ts halloween [--apply]` re-judges every event from today through Oct 31 with the AI (2026-10-23: 242 of 1,280), so the page and its "See all Halloween events" link (`tagsInclude=Halloween` in both views: the feed's tag filter is any-of, so it can't also require Family) cover the same events. The page is open only while the season runs (Oct 1-31); the rest of the year it says when it's back. The default "After dark" view leaves out Family-tagged events and picks the wildest by `scoreAshevilleWeird`; `?for=family` shows only Family-tagged events, picked by score. The family view drops the blood and glowing eyes. Either way the picks are shown by date unless `?sort=ranked`. The two nights ending Oct 31 get a taped poster wall (top 10, dealt round-robin into two columns on phones and four from md, so the ranking reads across); earlier days show up to 3 cards each under a tombstone (on phones the tombstone and each card's poster sit above the text, which gets the full width; from lg the card posters are 220px, not 170). Posters show at their own shape (we store no image sizes, so the wall settles as they load); ones that won't load turn into a drawn flyer (`components/holidays/Poster.tsx`). Admins (`isAdmin` in `lib/utils/admin.ts`) get small buttons on the page: hide an event, upload a poster for it, and (above the wall) search that weekend's events to add one to the wall, After dark only. They are rows in `season_picks` (migration `drizzle/0023_season_picks.sql`, which must be run on the live database by hand), written through `POST /api/admin/season-picks` (getUser → 401, isAdmin → 403). An event deduped into another row loses its edits. The page is always dark (`DARK_ONLY` in `components/ThemeProvider.tsx`, which also hides the theme toggle there). Decorations live in `components/holidays/halloween/` and animate only transform/opacity; reduced motion stops them and hides the ones that only make sense moving (`hw-float`, `hw-moving`). Through October (the `SEASONS` list in `lib/seasons.ts`, built so other holidays can join) every page's header shows an orange banner, a pumpkin beside the logo and a Halloween item in the Events menu, all linking here and drawn still, since their animations live in the page's own stylesheet. A season's dates are `MM-DD` (every year) or `YYYY-MM-DD` (that year only): the `/plan` letter's dark gray banner runs Nov 1-2, 2026 only, the two days before Election Day, with no logo badge or menu item (a season gets those only when its `LOOK` in `components/seasonal/SeasonalLinks.tsx` has them). Admins change a season's dates and its banner's text, colour and icon (an emoji in place of the drawn one), or turn it off, at `/admin/promotions` (an admin's account menu has one Admin link; the admin pages share a nav); a season with no `season_settings` row (migration `drizzle/0029_season_settings.sql`, run on the live database by hand) uses the defaults in `SEASONS`, and a failed read means the defaults too: the root layout waits on this read for every page, so one that hasn't answered in 3 seconds counts as failed, and after a failure pages use the defaults for a minute without asking again (a stuck read once timed out a Vercel build, 60 seconds a page; the read has no bind parameters, so an unanswered pipelined query is a possible cause, but nothing from that build is left to check: see "Connection pool"). The root layout takes the Eastern date and the seasons once per render (`SeasonProvider`); `useSeason` hydrates the season and the banner text from that date, then switches to the browser's own, so a page cached across Oct 1 or Nov 1 hydrates cleanly and then gains or drops the links (the header can render inside a client component, where the browser's date alone would disagree with the HTML).

### Summer Camps (`/camps`)

A directory of kids' summer camps within the D3 radius, for summer 2027 (plan:
`docs/camps/01-context-and-plan.md`, as changed by `04-v2-plan.md`). Pipeline: discovery
(`scripts/camps/discover.ts` → `data/camps/providers.json`) → extraction (`scripts/camps/extract.ts`:
the model + web search over our own fetched page text, one card per program, rows inside; Parks & Rec from
its WebTrac catalog) → import → pages. Since 2026-12-13 the model is Claude with its own web search and web fetch tools (`lib/camps/responses.ts`; it was Azure's `gpt-6.1-sol`, "Sol" in the code's comments and the docs). The extraction schema has 49 nullable fields and Claude's structured outputs allow 16, so the schema goes in the prompt and the reply is checked against it in code (`conformToSchema`, which all 742 stored extractions pass unchanged); a reply that doesn't fit is a failed attempt and is asked for again, and so is one written while Claude's web search or fetch was down or throttled with nothing coming back (`incomplete:web_tools`). The limits of 15 searches and 10 page reads cover a whole attempt, continuations after `pause_turn` included. The prompt and schema didn't change with the move. They did on 2026-12-23 (what counts as open now, whose date is the public opening, when a program may be `excluded`). The effort went to `medium` that day: in side-by-side runs on nine providers (made before the `excluded` rule) `low` lost 16 of 57 live camps to 10 at `medium`, and missed registration dates `medium` read. The refresh (`lib/camps/refresh.ts`) re-reads due providers
and re-extracts only when their pages changed. A new prompt or schema re-extracts nobody by itself (Matt, 2026-12-23: every provider once is about $60): each gets it when its pages next change, except, once, a provider whose cards the old prompt got wrong in a way code can see (`outdatedReason`: a page says sign-up is open and a card doesn't, or a card opens after its camp starts). **Only the nightly local task
re-extracts** (Matt, 2026-11-19: updates stay on his PC; it has the browser). The
daily Vercel `camps-refresh` cron is kept from extracting: it reads and compares, marks unchanged providers
checked, and leaves the changed ones due (`deferred`). "Changed" means the pages' fact lines
(`lib/camps/sourceLines.ts`: lines with a date, price, time, age or grade, or naming camp or
registration; stored as hashes in `camp_providers.source_lines`) gained or lost a line on two reads
in a row; each run's outcome quotes the new lines. Before that it hashed whole pages and four in
five "changes" were noise (login tokens in URLs, captchas, today's date). A provider's check fails
only when none of its own pages can be read; any other unreadable link is skipped (one calendar or
share link used to freeze the whole provider), a site with a broken certificate is read over plain
http, and `npm run cron:health` lists providers unreadable for 14+ days, and flags a last local run the model was out for, even partway (`extractionOutage`: for two weeks in December 2026 a rejected key failed every changed provider, and every run ended as a success). Providers whose live camps
are all more than 10 minutes past the drive limit aren't refreshed. The refresh also watches each
card's registration link (up to 6 per provider, beyond the pages its registration dates cite), where an opening date appears first. Lines that differ between two back-to-back reads (a rotating list) are remembered as unstable and never counted as a change. `/camps` filters client-side on rows (kid ages/grades, week,
drive, price, town, hours, registration, support), keeps filters in the URL, and shows an AI notice;
the list is cached in 4 parts (Next refuses a cache entry over 2MB). The page's HTML holds only the
plain view's first 30 cards (`firstCampPage` in `lib/camps/directory.ts`, which also has the sort the
browser uses); `CampDirectory` fetches every camp from `/api/camps/cards` once it's up, and until
then any other view (a filter, a search, another sort, saved kids) shows placeholder cards. Uncertain registration dates
read "unconfirmed" until Matt confirms the camp. Camp events join the main feed as source `CAMPS`
(`lib/camps/feedEvents.ts`, one per camp with a 2027 date, removed via `deadAt`, never `hidden`):
hidden from All events, exports, digests and chat unless the "Summer Camp" tag is selected, never
in Top 30, exempt from non-NC cleanup and dedup. **Run `npx tsx scripts/camps/sync-feed-events.ts
--apply` only after this code is deployed**: older code doesn't hide camp events. The header's
rotating tab or "More" menu (see Group Directory's header note) and the camps season banner (Jan 10 - Mar 31; held back from Nov 5 to leave December for a Christmas banner) link here.

**`/camps/dates`** lists when camp registration opens, in date order (`lib/camps/dates.ts`). The dates
parents set an alarm for are hand-kept in `data/camps/dates.json`, each read on the camp's own page
(`url`, `read`); edit that file to fix or add one, and update it when a camp posts something new. Every
other row comes from the directory: public or lottery 2027 dates announced to the day that the AI was
sure of or Matt confirmed, one line per provider and day. Rows meet the directory through `provider`: a
day both have is shown once, in the file's words; a guess (`unsure`, like the YMCA's January 1 from its
2025-26 handbook) or a bare month goes once the refresh finds a date or the camp says it's open. "Already
open" is passed openings plus camps whose card says they're open, and drops a provider once every program
is full; a hand-checked "open" with no date and nothing behind it in the directory goes 90 days after its
`read` date. A camp with no 2027 date is listed with last year's. `later` is what a row says once its day
has passed and no opening is known. `/api/camps/dates` is the same list
as a calendar to subscribe to (`?id=` for one date), and the share image draws the next five openings.

### Food trucks (`/food-trucks`)

Which food trucks are out, where and on which day, then every truck with its links (spec:
`docs/food-trucks/01-v1-spec.md`). Truck stops stay off the main events feed. The header
links here (a rotating tab, see Group Directory's header note).

- **Directory**: `data/food-trucks/trucks.json` (name, aliases, what it serves, links, `usualSpot` with
  hours) and `places.json` (venues with map points). Names match exactly after normalizing, so a new
  spelling needs an alias; the refresh prints the names it couldn't match. Never change a `key`.
- **Sources** (`lib/food-trucks/sources/`): venues' calendars (`venues.ts`), trucks' own schedules
  (`trucks.ts`) and both on Instagram (`instagram.ts`), some read by Claude from a page or image
  (about $0.05 a run, plus Instagram below). A failed read keeps the
  old rows, and stops nobody has re-checked for 7 days are hidden. A name we don't know shows only when
  the source is `trusted`.
- **Private bookings must never show.** Trucks' calendars mix them in with public stops, so
  `publicPlace` / `isPublicStop` in `parse.ts` keep only known places and names that read as public.
  A public place it drops needs an entry in `places.json`.
- **The day's list** is one card per truck, nearest first. It sorts from downtown until the visitor
  picks a place or taps "Use my location"; the page never asks for their location by itself (Matt,
  2026-12-22). On a holiday (`isHoliday`) only posted stops count: trucks we know just the usual
  hours of are listed separately under the count ("Holiday: check first"), and those hours are never
  given as a truck's next day out. A search also finds trucks by the stops they have on other days,
  and one that matches only by a place keeps just the stops there.
  Every truck opens a popup, with nothing posted too.
- **"Passing through"** lists the trucks that come seldom, below the day's list. They led the page
  until 2026-12-22, when Matt was fine with leaving them lower. It shows trucks with a `rare` phrase
  in `trucks.json` that have a stop within 15 miles of Pack Square, and drops one with more than 3
  such days in the next 30 (`components/food-trucks/rare.ts`). The phrases were set by hand from visits
  since late September (regulars had about 9 or more days, these 7 or fewer), most counts being
  minimums.
- **Logos**: each Monday `/api/cron/food-truck-logos` looks at every truck's Facebook picture, else its
  Instagram one, else its website's share image or logo, and adds any it hasn't seen for that truck
  (approved or rejected) to `food_truck_logos` as waiting, the first run included. It names them in
  Slack. Admins approve or reject them at `/admin/food-truck-logos`, which shows a truck's current
  logo beside the new one; a truck shows its approved logo and otherwise a picture of its food. Some
  finds are wrong (3 of 79 on 2026-12-22), so look at each. `npm run food-trucks:logos` runs the same
  check: `-- --dry-run` prints what it finds and uses no database, `--only <key,...>` takes just those
  trucks, and a database that isn't local needs `--live`. A run that can't read any picture, or
  can't add any it found, fails. The Instagram pictures count against the same hourly limit as the
  schedules below, so don't run it by hand in the hour before the food trucks cron.
- **Reviews** (Matt, 2026-12-26): a truck's Google stars and count are on its card, once it has 10
  reviews (`FEWEST_REVIEWS`), and its popup links to its Google and Facebook reviews. Facebook has no
  stars, and the share who recommend a truck is nearly always 94 to 100%, so only the number of
  reviews shows. `scripts/food-trucks/reviews.ts` reads both each Monday in the nightly job on Matt's
  PC, in a visible Chrome, signed out: 34 trucks a week, those that waited longest, so each gets a
  turn about every three weeks (Matt, 2026-12-27: reviews don't change much). Google refused after
  about 130 pages in 4 minutes, so it goes one page at a time with a pause, and a site's first
  refusal ends its run. Don't work around a refusal, and never give it an account. Scores not re-read
  for 60 days are hidden. A new `googleCid` goes first in the next run; a truck with only a Facebook
  page needs one run by hand with `--only <key>`, since pages without a score aren't tried again.
  In `trucks.json`,
  `googleCid` is the truck's own Google listing, matched by hand (never its restaurant's), and
  `facebookShared` marks a page that is another business's too, whose reviews are left out. Yelp
  refuses plain requests and checks browsers, so it is left out. If a truck or a site asks for its
  scores to come down, remove its `googleCid` or set `facebookShared`.
- **Small text under a truck stays on one line** (Matt, 2026-12-21): `rare`, `note` and `serves` have
  length limits, checked in `lib/food-trucks/directory.test.ts`.
- **Not read**: Highland Brewing answers 403 and fails every run, so its stops come only from trucks that
  list them (that is where Taste of Tampa and most rare visitors go); StreetFoodFinder's terms ban
  scraping. Don't work around either.
- **Instagram** (since 2026-12-21): Meta's Business Discovery API, with the token of `avl_go`
  (`INSTAGRAM_ACCESS_TOKEN`, `INSTAGRAM_USER_ID`; without them these sources are left out). The
  token needs `instagram_manage_insights`. It sees business and creator accounts only:
  `NOT_READABLE` lists the trucks it can't. Each account is a source of its own: 10 venues, and
  every truck with an account and no usual spot. A run makes 60 requests, which took about three
  quarters of what Meta allows in a rolling hour (`x-app-usage`, 2026-12-21), so there is little
  room for more accounts. Refused requests count too, so after its first refusal (`#4`) the reader
  asks nothing for an hour: don't run it by hand several times in a row. Posting is counted
  separately. Claude reads captions and pictures of month calendars; a name must be in the caption
  unless the post's picture was read. A set of posts is read once (`unstable_cache`), about $0.23
  for all of them.
- `npm run food-trucks:refresh -- --dry-run` reads without a database (`--only <key>` for one source);
  writing to a database that isn't local needs `--live`. It exits 1 when any source fails. The script
  doesn't clear the page's hour-long cache; the cron does.

### Email alerts (`/emails`)

Emails for anyone with an address, no account (plan, decisions and Postmark links:
`docs/email-alerts/01-plan.md`). Separate from the account digest on `/profile` and the Friday Top 30
email, which still go to accounts.

- **What people can ask for**: a saved feed filter (words, tags, venue, organizer, town, price, days, time
  of day), the Thursday email (6 things to do each day, Friday to Sunday) or what's new in the Top 30. The same box
  (`components/emails/EmailSignup.tsx`) is on the feed when a filter is on, on event pages, on `/emails` and
  behind the Top 30 bell for signed-out people.
- **Off until set up**: `emailOffer()` in `lib/config/env.ts` (a postal address, `EMAIL_POSTAL_ADDRESS`; set it only
  once migration 0034 has run). They go out on the same Postmark stream as the site's other emails. Until
  then `/admin/emails` has no tab and reads no tables. The root layout reads it once and hands it to
  the client, so pages pick a change up on the next deploy.
- **Confirming**: nothing is sent for an alert until the owner of the address confirms it. **Opening a link never
  confirms, stops or deletes anything**: mail scanners open links, and some run the page. The confirm and
  unsubscribe links show what they are about and one button that does it; only the mail app's own one-tap
  unsubscribe (`/api/emails/unsubscribe`) is a bare POST. The link
  carries the time its email was written (`confirm=<ms>`) and turns on only what was asked for by then, so
  nobody can slip an alert in behind it. That email says how many alerts were asked for and repeats nothing
  that was typed, since anyone can type in any address. The browser that confirmed remembers the address and token, so its later
  alerts go on at once; signing out or "Forget this device" forgets them.
- **Limits** (`email_signups`): 10 sign-ups an hour per connection, counted before the address is looked up, and
  3 confirmation emails a day per mailbox (+tags, and dots at Gmail, are one mailbox). Past that the answer is the
  usual one, nothing is sent and nothing changes, so the links already sent keep working.
- **Privacy**: an address never goes in a URL, a log, an error or PostHog, and the sign-up answer is the same
  whether or not the address is known. The token is in the emailed link, so PostHog never starts
  on `/emails/manage` (`instrumentation-client.ts`): its recorder could read the first address even after the page
  has taken the token out. The header's links there drop the query. Database
  errors go through `withoutQueryValues` before they are logged.
- **What counts as new** (`lib/emails/match.ts`): listed since the alert was made, not sent for it before, and
  not another date of a series already listed (same title, starting within 180 days of each other, and the same
  named organizer, venue or street address: a town in common isn't enough). Never "created since the last run":
  tags are written hours after an event is saved. Matching uses the feed's own client-side filter code
  and the default spam filter, once per distinct set of filters, and leaves out events that run daily, as the feed does.
  An alert that leaves tags out waits until an event has tags.
- **Never twice** (`lib/emails/send.ts`): a person's day and the events are written in one transaction before the
  email is sent. A run that dies in between costs that person one email. Everything for one person is
  one message, and an event is shown in it once (the Top 30 list aside). It shows at most 20 events for all
  their alerts, 10 for one, and links to the rest: Gmail cuts off a message past 102 KB, and with it the
  unsubscribe link. People go in a new order each day.
  A run stops when Postmark refuses or doesn't answer five in a row, and is recorded as failed, with a Slack
  message, then or when most emails failed. The second run, an hour later, sends to whoever the first missed.
- **The Thursday email** (`picks.ts`, `thursday.ts`): "6 things to do on Fri, Sat, and Sun" (Matt, 2026-12-23). For each
  of those days, the two best of each Top 30 list (overall, weird, social); one that is in already, under another list or
  day, gives its place to the next in that list. Each day shows them under "Top rated", "Top AVL weird" and "Top
  social". Only events with a start time and a venue or street address. Events used
  before, and titles from the last four issues, are left out; fewer than three picks means no Thursday email. An issue's
  picks are saved once, as it starts going out, in `season_picks` under `thursday-<date>`, so the second run sends the
  same ones. The picks an admin drops at `/admin/emails` are there too, as `hidden`. The email ends its picks
  with a link to Nathan's Newsletter.
- **The Top 30, on Thursdays** (`newInTop30` in `match.ts`; Matt, 2026-12-24): someone's first email has the whole list,
  later ones only the events that weren't in an earlier one, each with its place in the list ("#4"), and none when
  nothing joined. Another date of an event they had isn't new, by the same rule as for alerts. What was sent is in
  `email_alert_events`, every day of a multi-day event included. The Friday Top 30 email for accounts still has the full list.
- **Local and tests**: with `EMAIL_OUTBOX_DIR` set (ignored on Vercel) `sendOnStream` writes each email to a JSON
  file and calls nothing. With `TEST_DATABASE_URL` set it is always on, whatever `.env` says.

### Slack reports (`lib/reports/`)

- **Merged PRs**: GitHub calls `/api/webhooks/github` for pull request events (the repo's webhook
  settings: content type `application/json`, signed with `GITHUB_WEBHOOK_SECRET`). For a PR merged
  into main the route answers at once and then posts its title, linked, with 1-3 plain lines Claude
  writes from its description. A post that fails is only logged; GitHub's delivery still shows
  success.
- **Traffic**: `/api/cron/traffic-report` compares last Monday-to-Sunday's PostHog visitors on
  www.avlgo.com with the week before and posts only when they moved 20% and 100 or more: the
  numbers, and the pages (event pages counted together) and referring sites that moved most. No AI
  guesses at why (Matt, 2026-12-27). Needs `POSTHOG_PERSONAL_API_KEY` (a personal key that can
  read queries; the site's own key only sends) and `POSTHOG_PROJECT_ID`, else it skips. Bots were
  30k of 31k "visitors" in the week of Dec 7, 2026, so the queries apply the project's "internal
  and test users" filter (PostHog's settings; `{filters}` in the SQL), the one its charts use: 500
  to 950 visitors a week in December 2026. Change what counts as a bot there, not here.

### Local News (`/news`)

Built to `docs/news/05-v1-plan.md`; Matt's decisions are in `docs/news/decisions.md`.

- **Sources**: `lib/news/sources/*.ts`, listed in `lib/news/registry.ts` (nothing scans the directory). Test one with `npm run news:test -- <key>`. Mountain Xpress is `localOnly` and, since 2026-11-03, `paused`: Cloudflare 403s every request, and it is plain HTTP, so the click that gets the events calendar through can't help it. A module with `paused: '<reason>'` is left out of every run, local ones included. Buncombe County fetches from `nc-buncombecounty.civicplus.com` (see the scrapers note on www.buncombenc.gov). Reddit reads the official API with a personal-use script app (`REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`, `REDDIT_USERNAME`, `REDDIT_PASSWORD`; quote the password in `.env` if it has a `#`), so it runs on Vercel (ingest incl. local-only sources, then the AI step; `--ai-only`, `--loop` to drain). On Matt's PC a Windows scheduled task ("AVL GO local news") runs `news:local --loop` every 6h via `scripts/scheduled-local.ps1 -Job news` (`-Install` / `-Uninstall`; logs in `logs/news-local/`).
- **Tables**: `news_sources` (keyed by outlet domain; `enabled` is the takedown switch), `news_articles` (url is the only ingest identity; full text kept forever), `news_stories`, `news_days` (each day's AI "short version"). All deny-all under RLS. Every feed read uses `liveStories()` from `lib/news/db.ts`.
- **AI**: Claude, the same model as the events (`low` effort). Until 2026-12-13 it was Azure `gpt-6.1-sol`, and the eval below has not been rerun on Claude. An article goes live only when Buncombe is its subject. Stories marked `dirty` are recomputed from the DB; single-article stories use the article's headline/summary, multi-outlet ones get a synthesized one. A newsroom story shows only at importance ≥4 of 10 (`MIN_LIVE_IMPORTANCE`); Top = up to 5 stories a day scoring ≥14. `npm run news:eval` replays the labeled corpus in `data/news/eval/` (ship bar F1 ≥ 0.90).
- **Page**: `/news` is uncached. Each day opens with a bulleted AI short version; Top stories are big cards; everything else is a headline linking out plus its topic tag. Share links are `/news?s=<short_id>`.
- **Takedown**: `npx tsx scripts/news/takedown.ts <domain>` disables the outlet and hides its articles and every story they fed, in one transaction (`--dry-run`, `--enable`).
- `npm run cron:health` covers the news jobs, failing sources, stale local-only sources and the AI backlog.

### Group Directory

- `/groups` lists every non-hidden group (search + category chips, client-side, kept in `?q=` / `?cat=` via `history.replaceState` so Back restores them), grouped by category with the next upcoming event or "Last event <Mon YYYY>"; for one group's page see below. The cached query results carry a `GROUP_CACHE_SHAPE` version in their key: bump it when the cached shape or labels change, or dev/prod keep serving old entries. The header tabs are Events · a rotating tab · News · Parking · More (right-aligned menu). One of Disaster Plan, Playlist, Summer camps and Food trucks, picked at random on each page load, takes the rotating tab and the other three sit under More (Matt, 2026-11-18; Food trucks joined 2026-12-21; `ROTATING` in `components/EventTabSwitcher.tsx`). Food trucks holds the tab for everyone through January 6, 2027 (`FOOD_TRUCKS_TAB_UNTIL` in `app/layout.tsx`). All four versions of the tab and of More are in the HTML: a script in the root layout's `<head>` sets `<html data-nav-pick>` before first paint and `globals.css` hides the `nav-pick-N` versions that lost, so cached HTML never shows a swap. Client-side navigation keeps the pick; below sm the camps tab reads "Camps" ("Summer camps" runs off a 360px phone). ("Events" opens an All events / Top events / Your feed / Groups menu (`/events/this-weekend` is left out of it: that page is for people coming from a search), each with an icon; Groups lives only there since Disaster Plan (`/plan`) took its tab, and the Events tab highlights on group pages): on hover at lg+ with a fine pointer, where the label itself links to `/events`, and on tap otherwise). Your List is "Your feed" in the Events menu (which highlights on `/events/your-list`) and linked from `/profile`, and the signed-out account icon is a plain sign-in link, and Posters has no tab (`/posters` is reached by URL and by poster events' links back to their poster)
- **`/groups/[slug]` is written for someone who came from a search** (2026-12-22): most visits that start on a group page used to end there, without reaching the event lists. Two in three groups have nothing scheduled, so the page has to lead somewhere without an event of its own. In order: links to the event lists and the directory, what the group is with when, where and a Join button, its next event (or a note that nothing is listed, with the last date we have), more upcoming events (10 in all, the rest in a `<details>`), up to six similar groups, every group in its category, the other categories, three Top 30 picks (`DiscoverCard`, shared with event pages), events that started over an hour ago today (`splitStarted` in `lib/groups/pageEvents.ts`, worked out per request since the cache holds the whole day) and up to 50 past events, collapsed unless nothing is upcoming. A group whose last event was over 90 days ago says "No events listed since <Mon YYYY>". If the directory or the Top 30 fails to load, the page shows without it
- **Similar groups** (`lib/groups/relatedGroups.ts`) share the rarest words in name and description (TF-IDF, worked out per request, no AI), nudged towards the same category: the closest first, then the ones with something coming up. Support groups are only suggested to each other, and only close matches: "Blue Ridge" in both names had put mountain bike clubs on the page of a group for bereaved parents. With fewer than three suggestions the list of the whole category starts open. That list is also how search engines reach most group pages: `/groups` links only six per category in its HTML
- **Group SEO** (`lib/seo/groupSeo.ts`): the title adds the town when the name lacks it ("AVL Writers in Asheville, NC: Events & Info"), the description fills up with place and schedule to 160 characters, and the JSON-LD is a WebPage with breadcrumbs, the group as an Organization and its events as plain links. It names a group's Meetup page as its own but not its website, which can belong to a center that hosts several groups. No Event markup there on purpose: Google wants that on the event's own page. The sitemap's `lastmod` is the latest of the group's update, its most recently changed event, and `GROUP_PAGE_REVISED` in `lib/db/queries/groups.ts`: move that date when the page itself changes a lot
- Clicks on these links carry a `discover` property in PostHog, as on event pages: `group_next_event`, `group_last_event`, `group_similar`, `group_same_category`, `group_category`, `group_directory`
- Both pages render per request (`connection()`) over `unstable_cache` data keyed by the Eastern date and tagged `events` + `groups`, so the scrape job's cache invalidation refreshes them and yesterday's events never read as upcoming after midnight
- The list comes from a multi-agent pipeline documented in `data/groups/README.md`: discovery → research (`data/groups/research/`) → links pass → `directory-overrides.json` (final human calls) → `npx tsx scripts/groups/build-directory.ts` → `npx tsx scripts/groups/seed-groups.ts [--apply]`. Edit the overrides, not `directory.json`. The seed prints a coverage report and a parity check (the pages' SQL prefilter vs a full JS scan) that must come back clean
- Definition of a group (Matt): a specific set of people with a shared identity who return repeatedly. Not groups: trivia, open mics, karaoke, a business's paid classes/shows, low-value business networking, remote-only groups, anything outside Western NC

### City Status Badges (header)

- **`/parking`** (`app/parking/page.tsx`): live open spaces per garage (`components/parking/LiveGarages.tsx`, Google Maps directions per garage) over a static guide to garages, county decks, meters, private lots, free parking and tickets. The guide's facts were checked 2026-10-05 against the city/county pages cited at its foot (city pages updated 2026-07-02); rates change, so re-check those before editing. Meter holidays are not listed by the city and come from an older source
- `components/cityStatus/CityStatusBadges` now shows only the water badge, right after the tab switcher (below lg: a row under the tabs, rendered only while a notice is active). One shared `useQuery` (`useCityStatus.ts`) refetches `/api/city-status` every 60s while the tab is visible, for both the badge and `/parking`
- The water badge is orange for a boil-water advisory ("Boil water · Haw Creek") and a neutral pill with an amber droplet for outages ("Water outage · Starnes Cove Rd", "2 water outages"); at lg (1024-1279) it shows a short label ("Boil water" / "Outage"). It opens `WaterAlertModal` (native `<dialog>`): one plain section per notice, area as the heading, a "What to do" callout, then the city's cleaned-up text with tap-to-call numbers
- Header tabs are content-width: 36px tall below lg, 32px at lg+
- **Parking**: the city's public S3 feed `s3.amazonaws.com/avl-parking-decks/all-spaces.json` (4 city + 2 county decks, rewritten ~every minute; `available` is a string for city decks, a number for county). Hidden when the fetch fails or S3 `Last-Modified` is over 10 min old - never show stale counts as live
- **Water**: the city's undocumented Everbridge feed (the one behind ashevillenc.gov's water-quality-advisories page). The badge means a _serious_ issue (Matt's call, 2026-10-03: roughly 1,000+ people affected, nothing scheduled): every boil-water advisory (one whose title or message says "boil": the city has tagged a routine single-address repair with the "Boil Water Advisory" category, so the category alone is judged as an outage), plus unplanned outages whose notice reports "Number Affected" ≥ 1,000. Scheduled interruptions, "Informational" construction notices and valve checks never show. ~5% of hours over an 11-day replay (was ~22% under the 2026-10-01 rule, which also counted scheduled shutdowns, main-break wording and multi-street titles). The rule is documented at the top of `lib/cityStatus/water.ts` and is pure with an explicit `now`, so it can be replayed over a saved feed. A false all-clear on a boil advisory is the worst error, so ambiguity there resolves to "show it"
- `water` is `{status:'ok', active}` or `{status:'unavailable'}` (feed down, malformed water item, or data older than 20 min); the client keeps the last known advisories on `unavailable`. Feeds are timed `no-store` fetches inside `unstable_cache`; responses carry `s-maxage=60` (10 when degraded). The route is excluded from the `proxy.ts` matcher so polls don't trigger a Supabase session refresh / Set-Cookie
- Dev preview: `?cityPreview=boil`, `?cityPreview=outage` or `?cityPreview=outage1` (honored only when `NODE_ENV === 'development'`)
- "Open-sourced by Matt" is always in the header: below lg in row 1 (between the logo and the icon buttons, even with a water badge); at lg+ beside the icon buttons, hidden only while a water badge is showing (CSS `group-has-[[data-water-badge]]`, no client state). The footer credit ("Open-sourced and built by Matt") is one component, `components/FooterCredit.tsx`

### Public Events API & AI Discoverability

- **The public API is `/api/export/json`**, documented for people and AI agents at `/developers` (static page, question-shaped sections), `/openapi.json` (hand-written in `lib/api/openapi.ts`) and `/llms.txt` (`public/llms.txt`). Keep all three in step with the code when params or fields change
- **`format=compact`** (+ `limit` 1-100, default 20, and an opaque `cursor`) returns `{count, generated, timezone, events, nextCursor, hasMore}` with events `{id, title, startDate, location, price, aiSummary, url}`: `url` is the AVL GO page, `startDate` is RFC 3339 with the Eastern offset or a bare `YYYY-MM-DD` when `timeUnknown`, and `price` is null for "Unknown". Pages scan at most 1,500 rows, so a sparse filter can return an empty page with `hasMore: true`. Without `format` the full export is unchanged (all fields, source `url`, unpaginated)
- Code: parsing, the shared filter predicate (full, compact and Markdown select the same events) and SQL pushdown in `lib/api/publicEvents.ts`; headers, limits and the cursor in the DB-free `lib/api/publicEventsContract.ts`. Compact pages are cached with `unstable_cache` (tag `events`, 300s) under a shape version in the key: bump it when the response shape or filter semantics change, because Vercel's data cache survives deploys
- **Price filters**: `free` = free or no price listed (missing, "Unknown", "TBD"; "Ticketed" is not free), shared with the site via `isFreeEvent` in `lib/utils/eventFilterMatch.ts`. `confirmedFree` (API only) = the source lists it as "Free" or $0 (`parsePublicOfferPrice`)
- Exports send open CORS and `public, max-age=60, s-maxage=300, stale-while-revalidate=60`; they, `/developers`, `/openapi.json`, `/llms.txt`, `/sitemap.xml` and `/robots.txt` are excluded from the `proxy.ts` matcher so they never set session cookies. `robots.ts` disallows `/api/` but allows the two exports
- **Canonical host is `https://www.avlgo.com`** (the apex 308s to www). Every `NEXT_PUBLIC_SITE_URL || ...` fallback and `lib/seo/site.ts` say www; neither env var is set in Vercel. Don't switch to apex-primary: localStorage and auth cookies are per host. The root layout sets no canonical or `og:url` (only the homepage claims `/`)
- **Event JSON-LD** is built by `lib/seo/eventJsonLd.ts` and only states stored facts: no default venue, ZIP, street address, end time or ticket availability; town from the address segment before ", NC"; offers only for one unambiguous price; deduped/dead rows render but get no Event schema and `noindex`
- Rows with no physical address (no location, a bare venue name, online/hybrid) get **no** Event schema: Google requires `location.address` and rejects online-only events, so a partial Event is a critical Search Console error, not a weaker result (~5% of live rows on 2026-10-03)
- Event URLs end in the first 6 hex chars of the UUID, which is **not unique** (58 shared prefixes on 2026-10-03). `getEventBySlug` reads every row with the prefix and picks by the full slug; never look an event up by the short ID alone
- The sitemap lists live upcoming events with `lastmod = updatedAt ?? createdAt` (the crons don't advance `updatedAt` yet) and revalidates every 300s
- **Googlebot gets its metadata in `<head>`**: `htmlLimitedBots` in `next.config.ts` adds Googlebot to Next's own list (setting the option replaces that list, so it is built from Next's regex). Without it, pages with `generateMetadata` stream the title, description and canonical into `<body>` for Googlebot. The AI crawlers (GPTBot, ClaudeBot, PerplexityBot and others) are on the list for the page itself: one rendered per request sends its content after the loading skeleton, hidden until a script puts it in place, so a crawler that runs no scripts would miss it
- **A missing event, camp or group answers 200, not 404** (a URL no route matches is a real 404): the root `loading.tsx` wraps every route, so its skeleton is sent before the page's `notFound()` or `permanentRedirect()` runs; they arrive as a `noindex` tag and a meta refresh. Calling them from `generateMetadata` doesn't change the status and adds a second robots tag (tried 2026-11-19)
- **`/camps` weight**: Googlebot reads only the first 2 MB of a page, uncompressed. Until 2026-11-19 every camp's card data (~1.5 MB) was inlined for the client-side filters and came first in the stream, so the page was 2.0 MB with its heading and cards in the last 320 KB. Now the directory fetches that data (see Summer Camps) and the page is about 0.6 MB. Don't pass the whole camp list to a client component there again. Only the first 30 camps are links in its HTML; the rest reach Google through the sitemap
- **`useSearchParams()` needs its own `<Suspense>`** (see `UserMenu`, `EventTabSwitcher`): without one, every statically rendered page bails out to client rendering at the root `app/loading.tsx` boundary and ships no HTML content to crawlers
- **`/events` and `/events/top30` have their first events in the HTML** (`components/FirstEvents.tsx`: every Top event, score 15+, of today and the next two days, at least 30, from `lib/events/firstPage.ts`; or the Top 30), since the feed itself draws only once the app starts. One query gives `/events` both this list and the feed's first page (250 events of any score), and the page takes along whatever the list has beyond that, so no event vanishes when the feed takes over. It is a plain list everyone gets, made from the props alone, and each box has the height of the one the feed puts in its place, so nothing moves: change the spacing of `EventCard` or the feed's top rows and change it there too. Someone with filters (in the link or saved in the browser) sees the skeleton instead: a script in the root layout's `<head>` (`lib/events/feedFiltered.ts`) marks `<html data-feed-filtered>` before anything is drawn, and the feed takes the mark off once it's up. A new filter goes in that file as well. Filtered links have the plain page as their canonical, and `/events?tab=top30`, Top 30's old address, redirects to `/events/top30` (`next.config.ts`)
- **`/events/this-weekend`** (`lib/events/weekend.ts`) lists Friday to Sunday from the feed's own weekend query, as a visitor with no filters gets it (default spam filter on, daily runs off): the best six of each day as cards, then all the others by time. From Monday to Thursday it is the coming weekend; after that, the days that are over drop off, and today's events that began over 3 hours ago fold into "Earlier today" (listings have no end time). It renders per request over data cached per Eastern date, like the group pages. One event's showings on a day (`sameEventKey`: same title, venue and street address) are one entry with a link for each time, ranked by the best score among them, with a price only when they all have the same one. "Search and filter this weekend" opens the feed, which shows all events instead of Top Events when none of the ones found is a top one

### Error tracking (PostHog)

Errors go to PostHog error tracking (project "AVL Go"), from two places:

- **Browser**: `capture_exceptions: true` in `instrumentation-client.ts` sends uncaught errors and unhandled promise rejections. A page crash counts: Next reports an error caught only by its built-in error page as uncaught. Adding an `app/global-error.tsx` would end that (the error becomes "caught"), so one would have to call `posthog.captureException` itself, as `components/ErrorBoundary.tsx` does.
- **Server**: `instrumentation.ts` (`onRequestError`) passes failed page renders, route handlers and server actions to `reportServerError` (`lib/posthog/server.ts`, `posthog-node`), with the route pattern (`/events/[slug]`), the method, and Next's `revalidate_reason` (`stale` covers any cached-page render that wasn't asked for on demand, a first visit included, so it doesn't mean no visitor saw the failure). The properties it adds never include the path that was requested (`/api/camps/calendar/<token>.ics` has a private token in it) or a visitor id. It tries to send before returning, giving the flush 3 seconds at most. Next holds a failed route handler's response for that wait, but its render error callbacks don't wait at all when a page fails while rendering, and Vercel can pause the function once the response is out, so the hook hands its promise to Vercel's request context (`keepAliveFor`, the same call `waitUntil` from `@vercel/functions` makes), asking for the function to stay up while the send is attempted. That is best effort: it has only been seen to do nothing locally, where there is no such context. Errors a route catches itself (the crons catch theirs and return a 500) never reach it.

A failed Drizzle query's message carries the values it was run with (a signed-in visitor's id, what someone typed), and the database's own error can quote them too. `withoutQueryValues` strips both before the report, wherever the failed query sits in the error (on top, under a `cause`, inside an `AggregateError`): PostHog gets the SQL with its `$1` placeholders, the database error's name and code, and the stack. That covers bound parameters only. A value written into the SQL itself (`sql.raw`), a database error thrown without Drizzle's wrapper, and every other error's message go as they are, so keep private input bound and out of error messages (`ph-no-capture` only keeps names out of what PostHog records from the page).

Both need `NEXT_PUBLIC_POSTHOG_KEY` and do nothing without it (local setups). No source maps are uploaded, so stack traces show built file names (`.next/server/chunks/...`).

### Event pages lead to the lists

Most visitors land on one event's page from a search and leave (December 2026), so every full event page points to `/events` and `/events/top30` (`components/DiscoverEvents.tsx`). The event preview that opens from a list doesn't; `EventContent` is shared, so what differs is behind its optional props. `eventPageState` (`lib/events/pageState.ts`) decides the layout by Eastern day:

- **Upcoming** (today included): a slim row of two links above the picture, and a card under the description, above the Spotify player.
- **Past**: the title, a notice that the listed date has passed (never that the event is over: the scrape stores only the first day of many multi-day events), then the card with up to three suggestions, then the original details without the Calendar button.
- **Inactive** (`deadAt`): the past layout with its own notice. A deduped row goes by its date. Neither gets a heart, since Your feed leaves them out.

The suggestions (`lib/events/discoverPicks.ts`) are the most similar upcoming event, the best-rated of the 25 closest events if it beats that one and is within 30 days, and the top of the Top 30; the Top 30 fills any gap. Each link carries `data-ph-capture-attribute-discover` (`bar_all`, `bar_top30`, `card_all`, `card_top30`, `card_event`, `saved_feed`), which PostHog stores as `discover` on the click.

Saving an upcoming event on its page shows a link to Your feed, and its Calendar menu offers the Top 30 subscription. Calendar entries people save, from pages and cards alike, link back to the event's page and the Top 30 (`lib/utils/calendarDetails.ts`).

When an event that's over has a later date (`sameEventKey`: same title, venue and street address, ignoring case and spacing; when the listing names only a town, the same organizer, and without one nothing matches), its soonest one is the first suggestion, labelled "Next one". `getNextDate` asks the database for it, because the similar events leave out any without an embedding, and caches the answer for each event and Eastern date. The card also links to `/events/this-weekend` (`card_weekend`).

### Page views (PostHog)

`capture_pageview: 'history_change'` in `instrumentation-client.ts` counts clicks between our own pages as well as full page loads. Until it shipped (December 2026) only full loads counted, so earlier page views, time on page and bounce rates can't be compared with later ones. Opening an event's preview from a list changes the address, so it counts as a view of that event; `event_page_shown` (sent only by the full event page, with `state`: `upcoming` | `past` | `inactive`) tells the two apart.

### Dark Mode

- `next-themes` for theme management
- `ThemeToggle` component
- Persists preference in localStorage

---

## Scripts Reference

| Script                         | Purpose                                        |
| ------------------------------ | ---------------------------------------------- |
| `npm run dev`                  | Start development server                       |
| `npm run db:setup-local`       | Local Postgres + `.env` + optional seed        |
| `npm run build`                | Build for production                           |
| `npm run test:avl`             | Test AVL Today scraper                         |
| `npm run test:eventbrite`      | Test Eventbrite scraper                        |
| `npm run test:meetup`          | Test Meetup scraper                            |
| `npm run test:harrahs`         | Test Harrah's scraper                          |
| `npm run test:orangepeel`      | Test Orange Peel scraper                       |
| `npm run test:greyeagle`       | Test Grey Eagle scraper                        |
| `npm run test:storyparlor`     | Test Story Parlor scraper                      |
| `npm run test:misfit`          | Test Misfit Improv scraper                     |
| `npm run test:udharma`         | Test UDharma scraper                           |
| `npm run test:library`         | Test library scraper (7 systems)               |
| `npm run test:cityofasheville` | Test City of Asheville meetings scraper        |
| `npm run test:buncombecounty`  | Test Buncombe County calendar scraper          |
| `npm run test:parksrec`        | Test Asheville Parks & Rec scraper             |
| `npm run test:bountifulcities` | Test Bountiful Cities calendar scraper         |
| `npm run test:venues`          | Test the venue calendars (`-- <key>`)          |
| `npm run food-trucks:refresh`  | Read the food truck calendars (`-- --dry-run`) |
| `npm run food-trucks:reviews`  | Read trucks' review scores (`-- --dry-run`)    |
| `npm run db:check`             | Check database connection                      |
| `npm run db:count`             | Count events by source                         |
| `npm run db:tags`              | Check tag statistics                           |
| `npm run db:clear`             | Clear all events (destructive!)                |
| `npm run backfill`             | Backfill Eventbrite events                     |
| `npm run backfill:embeddings`  | Backfill embeddings for existing events        |
| `npm run tag:events`           | Tag all untagged events                        |

---

## Deployment

### Vercel Configuration (`vercel.json`)

```json
{
  "fluid": true,
  "crons": [
    { "path": "/api/cron/scrape", "schedule": "0 */6 * * *" },
    { "path": "/api/cron/verify", "schedule": "5 */3 * * *" },
    { "path": "/api/cron/ai", "schedule": "20 */3 * * *" },
    { "path": "/api/cron/cleanup", "schedule": "30 1,4,7,10,13,16,19,22 * * *" },
    { "path": "/api/cron/dedup", "schedule": "0 8 * * *" },
    { "path": "/api/cron/top30-rank", "schedule": "45 8 * * *" },
    { "path": "/api/cron/email-digest", "schedule": "0 12 * * *" },
    { "path": "/api/cron/top30-weekly", "schedule": "0 15 * * 5" },
    { "path": "/api/cron/playlist", "schedule": "0 11 * * 0" },
    { "path": "/api/cron/email-alerts", "schedule": "30 11,12 * * *" }
  ]
}
```

- **Fluid Compute**: Enabled for longer function execution (up to 800s for scrape/ai/verify jobs)
- **Cron Schedule**: Scrape at :00, verify at :05 (every 3h), AI processing at :20 (every 3h), cleanup 8x daily, dedup daily at 4 AM ET, email digests daily at 7 AM ET, Top 30 email Fridays 11 AM ET
- **Known prod gaps**: four sources (and nine venues of VENUE_CALENDAR) are local-only and are deliberately skipped on Vercel, so a periodic local full scrape (see `scripts/run-full-cron-local.ts`, `scripts/run-facebook-local.ts`, `scripts/drain-ai-backlog-local.sh`) is required to keep them current:
  - **MountainX** (~9,700 events) — On 2026-11-03 mountainx.com served Cloudflare's "Sorry, you have been blocked" page to Matt's IP, even to plain `curl`; it was back to the usual challenge a few hours later. **The browser tier only gets through when a person clicks Cloudflare's "verify you are human" checkbox in the window it opens**: that is how the 2026-10-22 fix "worked", and why the unattended 23:30 runs failed every night from 10-22 to 11-01. **So Mountain Xpress runs only by hand**: `npm run scrape:mountainx` (`scripts/run-mountainx.ts`, calls `/api/cron/scrape?source=Mountain%20Xpress`, no dev server, no Facebook) with someone at the screen to click, once per month page (3-4 a run since the window went from 56 to 90 days on 2026-12-06, each waiting up to 2 min for the click; 2026-11-03: 1,257 events, 423 new). The home IP has been blocked outright since 2026-11-03, so the script goes out through Windscribe (Matt's call, 2026-11-04): it connects to one location (`--vpn <place>`, default the Atlanta "Peachtree" server, since "Magic City" connects but carries no traffic; `--no-vpn` for the home IP), and puts Windscribe back afterwards, Ctrl+C included. A block on that IP too ends the run; it never rotates to another server. It is `attended: true` in `SCRAPERS`, so no scheduled, `?only=local` or full run includes it; only `?source=` does, and `cron:health` flags `MOUNTAIN_X` once it goes 24h without one. A block page is the site's own rules refusing that IP, not a challenge, so no retry or click gets past it: `fetchAsChrome` throws `SiteBlockedError` on it without retrying, and the scraper then skips its other paths. If a block sticks, set `paused: '<reason>'` on its `SCRAPERS` entry (and the news source), which leaves it out of every run, local ones included, and ask Mountain Xpress for an allowlist or a feed. Cloudflare challenges Node's default TLS/ALPN fingerprint, **not** the IP: `curl` gets 200 where Node's `fetch` gets "Just a moment...", and no amount of header spoofing helps. The scraper now issues requests through an undici `Agent` with `allowH2: true` **and** Chrome's cipher order — both halves are required, either alone still 403s. Three tiers: Tribe REST API → month-view HTML (JSON-LD), both over that dispatcher → patchright with a **fresh browser context per month** (a shared context carries a Cloudflare cookie that poisons later navigations). 403s are transient reputation checks, so `fetchAsChrome` retries with backoff rather than falling through a tier. Gated by `localOnly: true` in the scrape route's `SCRAPERS` registry. The gate was lifted on 2026-09-02 to test the dispatcher from Vercel: it succeeded on roughly half of runs until 2026-09-15, then Cloudflare began challenging every request from Vercel's egress while the same code kept working locally, so the gate went back on 2026-09-17. Since ~2026-10-17 both HTTP tiers are challenged locally too (even `curl`), and headless patchright never clears the challenge, so only the browser tier works, and only with a person's click (above): it runs **headed** (a Chrome window opens) with the browser's **own** user agent (the `CHROME_USER_AGENT` override on a newer Chrome never clears). A month page with no JSON-LD events throws instead of returning 0 (three nights of 0-event "successes" hid the block). Month-view descriptions are entity-encoded HTML excerpts ending "... Read more"; `cleanMonthDescription` turns them into the API path's plain text so the upsert keeps the stored full description.
  - **NC Stage** (ThunderTix box office, ~100 events) — same `fetchAsChrome` dispatcher and the same Vercel-only Cloudflare block since 2026-09-15; `localOnly: true` since 2026-09-17.
  - **Facebook** — needs browser automation plus session cookies. Gated by `isFacebookEnabled()`, which returns false on Vercel.
  - **Asheville Parks & Rec** (WebTrac, ~130 events) — Cloudflare 403s Node's fetch; `fetchAsChrome` gets through locally. Never tried from Vercel, so `localOnly: true` by assumption (added 2026-10-01). The patchright fallback must keep a desktop Chrome UA: the HeadlessChrome UA is hard-blocked. Its dates only advance on local runs, so an ongoing activity's listed session can pass between runs.

  All of these gates key off `process.env.VERCEL` via `isLocalScrapeRuntime()` in `lib/config/env.ts`, so a local run picks them up automatically with no flag to set. The scrape job's `result.skippedSources` records what was skipped on each run — on Vercel expect `["Mountain Xpress", "NC Stage", "Asheville Parks & Rec", "Facebook"]` plus the nine local-only venue calendars (`localOnly` in `VENUES`) and `failures.scrapers: 0`. Paused sources (no event scrapers at present) are left out of every run, local ones included, and listed in `result.pausedSources`.

  On Matt's PC a Windows scheduled task ("AVL GO local events") runs nightly at midnight: `scripts/scheduled-local.ps1 -Job events` → `scripts/run-local-events.ts`, which calls the scrape route handler directly (no dev server) with `?only=local`, so it scrapes just the `localOnly` sources (not Mountain Xpress, which is `attended`) + Facebook (~3 min plus ~8 for Facebook). It reruns Facebook standalone when the in-scrape pass keeps under 100. Upsert and rule-based dedup run as usual (dedup reads every live row, so local events still dedup against the server-scraped ones); the other scrapers and all AI enrichment are left to the Vercel crons. That run is a `scrape` row with `result.onlyLocal = true` (`cron:health` marks it "(local)"). It does not do the `local-scrape-enrich` skill's top-100 dupe review. Logs in `logs/events-local/`.

### Max Duration

- `/api/cron/scrape`: 800s (13+ minutes, requires Fluid Compute)
- `/api/cron/verify`: 800s (verifies up to 30 events missing data)
- `/api/cron/ai`: 800s (13+ minutes, requires Fluid Compute)
- `/api/cron/cleanup`: 300s (5 minutes)
- `/api/cron/dedup`: 300s (5 minutes)
- `/api/cron/top30-rank`: 600s (two AI calls of under a minute each; each may retry once at 180s)
- `/api/cron/playlist`: 800s (worst-case AI, Spotify and sold-out timeouts exceed 300s)
- `/api/cron/email-alerts`: 300s (stops starting new sends after 240s and records a failed run; running it again that day sends the rest)

### Manual Cron Trigger

```bash
curl -X GET https://your-domain.vercel.app/api/cron/scrape \
  -H "Authorization: Bearer YOUR_CRON_SECRET"
```

---

## Common Issues & Solutions

### "DATABASE_URL is not defined"

- Ensure `.env` file exists in project root
- Check that `lib/config/env.ts` is imported before database access

### AI not generating embeddings or reading posters

- Verify `GEMINI_API_KEY` is set
- Check `isAIEnabled()` returns true
- Model may be unavailable; check Gemini API status

### AI tags, summaries or scores not generating

- Verify `CLAUDE_API_KEY` is set
- Check `isClaudeEnabled()` returns true

### Events not appearing

- Check if filtered by default spam filter (Settings -> disable)
- Verify events are in NC (location filter may be removing them)
- Check database has events: `npm run db:count`

### Duplicate events appearing

- Run cleanup: `curl /api/cron/cleanup -H "Authorization: Bearer ..."`
- Rule-based dedup runs in scrape job
- AI dedup runs daily at 4 AM ET

### Images not loading

- AI-generated images are now in Supabase Storage
- Check Supabase Storage bucket permissions
- Legacy base64 images may still exist for older events

---

## Data Flow

```
[Scraper Sources]
    │
    ├── AVL Today API ─────┐
    ├── Eventbrite ────────┤
    ├── Meetup GraphQL ────┤
    ├── Facebook* ─────────┤
    ├── Harrah's ──────────┼──▶ [Scraped Events]
    ├── Orange Peel ───────┤         │
    ├── Grey Eagle ────────┤         ▼
    ├── Live Music AVL ────┤   [Location Filter]
    ├── Explore Asheville ─┤   (remove non-NC)
    ├── Misfit Improv ─────┤         │
    ├── UDharma ───────────┤         ▼
    ├── NC Stage ──────────┤   [Upsert to DB]
    └── Story Parlor ──────┘   (scrape job)
                                     │
                                     ▼
                            [AI Processing Job]
                            (tags, summaries,
                             embeddings, images)
                                     │
                                     ▼
                            [Cleanup Job]
                            (dead, non-NC,
                             cancelled, dupes)
                                     │
                                     ▼
                            [AI Dedup Job]
                            (semantic dupes)
                                     │
                                     ▼
                              [SSR Page Load]
                                     │
                                     ▼
                            [Client Filtering]
                            (search, price,
                             blocked, tags)
                                     │
                                     ▼
                              [EventFeed UI]
```

---

## Testing Locally

```bash
# 1. Install dependencies
npm install

# 2. Set up environment
cp .env.example .env
# Edit .env with your Supabase DATABASE_URL and optional API keys

# 3. Push database schema
npx drizzle-kit push

# 4. Test scrapers
npm run test:avl
npm run test:eventbrite
npm run test:meetup

# 5. Backfill data
npm run backfill

# 6. Start dev server
npm run dev

# 7. Trigger manual scrape (in another terminal)
curl http://localhost:3000/api/cron/scrape -H "Authorization: Bearer YOUR_CRON_SECRET"
```

---

## Code Quality Notes

- **TypeScript strict mode**: Enabled
- **Tests**: `npm test` runs Vitest (`*.test.ts`, under `TZ=UTC` like Vercel) on pure logic plus the chat scripts' offline checks; `*.db.test.ts` files run against their own local Postgres database, `avlgo_test` (`TEST_DATABASE_URL` to change it; `test/database.ts` refuses any name not ending in `_test`), which the run creates and pushes the schema into. Never point `DATABASE_URL=... npx drizzle-kit` at another database: `lib/config/env.ts` lets `.env` override it. `npm run test:browser` runs Playwright (`test/browser/*.spec.ts`, in the installed Chrome) against a production build on port 3100 that reads `avlgo_browser_test`, which `test/browser/prepare.ts` refills with a few sample events each run (`TEST_DATABASE_URL` makes `lib/config/env.ts` point the app there instead of `.env`'s database). Scrapers are still checked by hand with `npm run test:<scraper>`
- **Component styling**: Inline Tailwind classes
- **State management**: React hooks + Supabase for persistence
- **Theme**: next-themes for dark mode support
