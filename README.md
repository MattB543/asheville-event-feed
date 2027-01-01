# Asheville Event Feed (AVL GO)

A web app that aggregates events from 10+ sources for the Asheville, NC area, featuring AI-powered tagging, semantic search, and user authentication.

## Features

- Aggregates events from multiple sources (AVL Today, Eventbrite, Meetup, Facebook, venue calendars, and more)
- AI-powered event tagging and extraction from uploaded posters
- AI summaries and semantic search with vector embeddings
- Conversational AI chat for event discovery
- User authentication with Google OAuth
- Curator profiles - create public curated event lists
- Client-side filtering, search, and preferences sync
- Block hosts/keywords you don't want to see
- Hide individual events
- Dark mode support
- Responsive design for mobile and desktop

## Tech Stack

- **Framework:** Next.js 16 (App Router)
- **Database:** Supabase PostgreSQL with pgvector
- **ORM:** Drizzle ORM
- **AI:** DeepSeek via OpenRouter (enrichment, image transcription and chat) + Google Gemini (embeddings, poster vision and résumé PDFs)
- **Auth:** Supabase Auth + Google OAuth
- **Styling:** Tailwind CSS v4
- **Deployment:** Vercel (with Fluid Compute)

## Quickstart (5 minutes)

Want to get this running locally? Here's the fastest path:

**On a Mac with Homebrew Postgres:** `npm install && npm run db:setup-local` sets up a local database (installing pgvector if needed), writes `DATABASE_URL` to `.env`, fills in the public sign-in keys from avlgo.com so Google sign-in works locally, and offers to copy the live site's upcoming events in, scores included. Then `npm run dev`. The steps below are the hosted-Supabase route.

### 1. Get a free database

Head to [supabase.com](https://supabase.com) and create a new project. Once it's created, go to **Settings > Database** and copy the **Connection Pooler** URI (Transaction mode). It looks something like:

```
postgresql://postgres.[project-ref]:[password]@aws-0-us-east-1.pooler.supabase.com:6543/postgres
```

### 2. Set up your environment

Copy the example env file and add your database URL:

```bash
cp .env.example .env
```

Then edit `.env` and paste your Supabase connection string:

```bash
DATABASE_URL=postgresql://your-connection-string-here
```

That's the only required variable. The others are optional (AI features, auth, etc.).

### 3. Install and set up the database

```bash
npm install
```

For hosted Supabase, use a reviewed SQL migration in the SQL editor. Keep RLS enabled and check grants for both client roles. For a new project, generate and review a baseline from the current schema in an empty local database first. The incremental files in `drizzle/` assume existing tables. Never push the Drizzle schema to a hosted database. It omits the live policies and can disable RLS.

### 4. Check a scraper

`npm run test:avl` previews upcoming events without storing them. For scraper tests that support `--db`, set `TEST_DATABASE_URL` to a disposable local PostgreSQL database whose name ends in `_test`. The manual AI, deduplication and sequential scraping scripts require a local database. Scheduled jobs use their own configuration.

### 5. Run it

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) and you should see events!

### Troubleshooting

**"tsx: command not found"** - Run `npm install -D tsx` to add it locally.

**No events showing** - Make sure the backfill completed. Check with `npm run db:count`.

**Database connection errors** - Double-check your `DATABASE_URL` in `.env`. Make sure you're using the Connection Pooler URL from Supabase.

---

## Getting Started (Detailed)

### Prerequisites

- Node.js 20+
- Supabase account (free tier works)
- Optional: Gemini API key for embeddings, poster extraction and résumé PDFs
- Optional: OpenRouter API key for DeepSeek

### Environment Variables

Create a `.env` file in the project root:

```bash
# Required
DATABASE_URL=postgresql://...

# Optional - Cron authentication
CRON_SECRET=your-random-secret-min-16-chars

# Optional - AI Features (Google Gemini)
GEMINI_API_KEY=your-gemini-api-key

# Optional - DeepSeek via OpenRouter (deepseek/deepseek-v4.1-flash-1214)
OPENROUTER_API_KEY=

# Optional - Supabase Auth
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
NEXT_PUBLIC_GOOGLE_CLIENT_ID=
```

See `.env.example` for the full list of optional variables. Set `OPENROUTER_API_KEY` on the server and in the environment running local scripts. The model is pinned in `lib/ai/provider-clients.ts`. The camps pipeline also uses OpenRouter’s web search and fetch tools.

For automated pull request reviews and `@deepseek` requests, set `OPENROUTER_API_KEY` separately as a GitHub Actions repository secret. Both jobs use OpenCode with the same pinned model and skip AI work when the secret is absent. The mention workflow can push code changes for authorized contributors.

### Installation

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to view the app.

### Database Setup

Follow [the database setup instructions](#3-install-and-set-up-the-database). Schema push is limited to disposable local databases.

## Available Scripts

### Development

```bash
npm run dev             # Start development server
npm run build           # Build for production
npm run start           # Start production server
npm run lint            # Run ESLint
npm run cron:schedule   # View cron job schedules and next run times
```

### Database Management

```bash
npm run db:check     # Check database connection
npm run db:count     # Count events by source
```

### Scrapers

```bash
npm run test:avl         # Test AVL Today scraper
npm run test:eventbrite  # Test Eventbrite scraper
npm run test:meetup      # Test Meetup scraper
npm run test:harrahs     # Test Harrah's scraper
npm run test:orangepeel  # Test Orange Peel scraper
npm run test:greyeagle   # Test Grey Eagle scraper
```

#### Local Facebook events

Set `FB_ENABLED=true` and `FB_USE_BROWSER_PROFILE=true` in the local `.env`. Use the same OS account as the nightly task.

1. Run `npm run facebook:login`. Sign in directly in the dedicated Chrome window, complete any verification, then close that window without signing out.
2. Run `npm run scrape:facebook`. Leave Chrome open while it works. The command saves qualifying events in the configured database, copies photos, runs deduplication, and records the result in `cron_job_runs`.
3. Run `npm run cron:health -- 1` to check the latest Facebook result. If the session expires, repeat steps 1 and 2.

The browser keeps the session in a separate profile outside the repository. This mode ignores the legacy Facebook cookie values when starting Chrome. Login failures mark the run as failed, preserve results from other sources, and appear in the nightly log and health report. A zero-event result also raises a warning until a newer Facebook run returns events.

### AI Features

```bash
npm run test:tagging     # Test AI tagging
npm run test:image-gen   # Test AI image generation
npm run test:summary     # Test AI summary generation
npm run test:embedding   # Test embedding generation
npm run tag:events       # Tag all untagged events
npm run backfill:embeddings  # Backfill embeddings
```

## API Routes

| Endpoint                    | Method      | Description                                   |
| --------------------------- | ----------- | --------------------------------------------- |
| `/api/cron/scrape`          | GET         | Trigger event scraping (requires auth)        |
| `/api/cron/ai`              | GET         | Trigger AI processing (requires auth)         |
| `/api/cron/cleanup`         | GET         | Cleanup dead/duplicate events (requires auth) |
| `/api/cron/dedup`           | GET         | AI semantic deduplication (requires auth)     |
| `/api/health`               | GET         | Health check endpoint                         |
| `/api/chat`                 | POST        | AI conversational event discovery             |
| `/api/preferences`          | GET/POST    | User preferences sync                         |
| `/api/events/[id]/favorite` | POST/DELETE | Favorite/unfavorite events                    |
| `/api/events/submit`        | POST        | Submit new event                              |
| `/api/export/xml`           | GET         | RSS XML export                                |
| `/api/export/markdown`      | GET         | Markdown export                               |

## Event Sources

The app scrapes events from 10+ sources:

| Source            | Method                          |
| ----------------- | ------------------------------- |
| AVL Today         | CitySpark API                   |
| Eventbrite        | HTML scraping + API             |
| Meetup            | GraphQL API                     |
| Facebook          | Browser automation (local only) |
| Harrah's Cherokee | Ticketmaster API                |
| Orange Peel       | Ticketmaster API + JSON-LD      |
| Grey Eagle        | JSON-LD                         |
| Live Music AVL    | ICS feeds                       |
| Explore Asheville | Public API                      |
| Misfit Improv     | Crowdwork API                   |
| NC Stage          | ThunderTix                      |
| Story Parlor      | Squarespace JSON-LD             |

## Deployment

### Vercel (Recommended)

1. Push to GitHub
2. Import project in Vercel
3. Add environment variables in Vercel dashboard
4. Deploy

The cron jobs are configured in `vercel.json`:

- Scraping runs every 6 hours
- AI processing runs 10 minutes after scraping
- Cleanup runs 8 times daily
- AI deduplication runs daily at 5 AM ET

### Manual Cron Trigger

```bash
curl -X GET https://your-domain.vercel.app/api/cron/scrape \
  -H "Authorization: Bearer YOUR_CRON_SECRET"
```

## Project Structure

```
asheville-event-feed/
├── app/                      # Next.js App Router
│   ├── api/                  # API routes (cron, chat, preferences, etc.)
│   ├── auth/                 # Auth routes (callback, signout)
│   ├── events/[slug]/        # Individual event pages
│   ├── login/                # Login page
│   ├── profile/              # User profile page
│   ├── u/[slug]/             # Curator profile pages
│   └── page.tsx              # Main page
├── components/               # React components
├── lib/
│   ├── ai/                   # AI integrations (OpenRouter, Gemini)
│   ├── db/                   # Database schema and queries
│   ├── scrapers/             # Event source scrapers
│   ├── supabase/             # Supabase client and utilities
│   └── utils/                # Utility functions
└── scripts/                  # CLI utility scripts
```

## License

MIT
