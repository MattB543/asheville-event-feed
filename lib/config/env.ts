import * as dotenv from 'dotenv';
import * as path from 'path';
import { SITE_URL } from '@/lib/seo/site';
import { assertTestDatabase, TEST_OUTBOX_DIR } from '../../test/database';

// Load .env file with override:true to always prefer local .env over OS env vars
// This ensures consistent behavior between development and scripts
dotenv.config({
  path: path.resolve(process.cwd(), '.env'),
  override: true,
});

// A test run names its own database and never sends an email; both must win over .env above
if (process.env.TEST_DATABASE_URL) {
  assertTestDatabase(process.env.TEST_DATABASE_URL);
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  process.env.EMAIL_OUTBOX_DIR = TEST_OUTBOX_DIR;
}

// Export typed environment variables
export const env = {
  get DATABASE_URL() {
    return process.env.DATABASE_URL!;
  },
  get GEMINI_API_KEY() {
    return process.env.GEMINI_API_KEY;
  },
  get GEMINI_IMAGE_MODEL() {
    return process.env.GEMINI_IMAGE_MODEL;
  },
  get GEMINI_VISION_MODEL() {
    return process.env.GEMINI_VISION_MODEL;
  },
  get CRON_SECRET() {
    return process.env.CRON_SECRET;
  },
  get OPENROUTER_API_KEY() {
    return process.env.OPENROUTER_API_KEY;
  },
  get SLACK_WEBHOOK() {
    return process.env.SLACK_WEBHOOK;
  },
  // Supabase Auth
  get NEXT_PUBLIC_SUPABASE_URL() {
    return process.env.NEXT_PUBLIC_SUPABASE_URL;
  },
  get NEXT_PUBLIC_SUPABASE_ANON_KEY() {
    return process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  },
  // Postmark Email
  get POSTMARK_API_KEY() {
    return process.env.POSTMARK_API_KEY;
  },
  get POSTMARK_FROM_EMAIL() {
    return process.env.POSTMARK_FROM_EMAIL;
  },
  // Which Postmark stream carries the email alerts (lib/emails): the one every other email uses,
  // unless they are given a Broadcast stream of their own
  get POSTMARK_BROADCAST_STREAM() {
    return process.env.POSTMARK_BROADCAST_STREAM?.trim() || 'outbound';
  },
  get THURSDAY_EMAIL_ENABLED() {
    return process.env.THURSDAY_EMAIL_ENABLED?.trim() === 'true';
  },
  // Shown at the foot of those emails; US law wants a postal address in commercial ones
  get EMAIL_POSTAL_ADDRESS() {
    return process.env.EMAIL_POSTAL_ADDRESS?.trim();
  },
  get NEXT_PUBLIC_APP_URL() {
    return process.env.NEXT_PUBLIC_APP_URL || SITE_URL;
  },
  // Jina Reader API (for event verification)
  get JINA_API_KEY() {
    return process.env.JINA_API_KEY;
  },
  // Clay webhook/API integration for TEDx LinkedIn enrichment
  get CLAY_WEBHOOK() {
    return process.env.CLAY_WEBHOOK;
  },
  get CLAY_WEBHOOK_SECRET() {
    return process.env.CLAY_WEBHOOK_SECRET;
  },
  get CLAY_API_KEY() {
    return process.env.CLAY_API_KEY;
  },
  get CLAY_TABLE_ID() {
    return process.env.CLAY_TABLE_ID;
  },
  // GitHub API (for profile enrichment in matching pipeline)
  get GITHUB_TOKEN() {
    return process.env.GITHUB_TOKEN;
  },
  // Spotify (weekly playlist). The refresh token comes from a one-time login as
  // the playlist's owner; see CLAUDE.md "Weekly Spotify Playlist".
  get SPOTIFY_CLIENT_ID() {
    return process.env.SPOTIFY_CLIENT_ID;
  },
  get SPOTIFY_CLIENT_SECRET() {
    return process.env.SPOTIFY_CLIENT_SECRET;
  },
  get SPOTIFY_REFRESH_TOKEN() {
    return process.env.SPOTIFY_REFRESH_TOKEN;
  },
  get SPOTIFY_PLAYLIST_ID() {
    return process.env.SPOTIFY_PLAYLIST_ID;
  },
  // Optional: lets the playlist mark sold-out Eventbrite shows
  get EVENTBRITE_API_TOKEN() {
    return process.env.EVENTBRITE_API_TOKEN;
  },
  // Admins (lib/utils/admin.ts): comma-separated user IDs, each of whom gets every admin tool
  get SUPER_ADMIN() {
    return process.env.SUPER_ADMIN;
  },
} as const;

// Helper to check if AI features are enabled
export function isAIEnabled(): boolean {
  return !!env.GEMINI_API_KEY;
}

// Shared by chat, enrichment and the scheduled jobs
export function isOpenRouterEnabled(): boolean {
  return !!env.OPENROUTER_API_KEY;
}

// Helper to check if Slack notifications are enabled
export function isSlackEnabled(): boolean {
  return !!env.SLACK_WEBHOOK;
}

// Helper to check if Postmark email is enabled
export function isPostmarkEnabled(): boolean {
  return !!(env.POSTMARK_API_KEY && env.POSTMARK_FROM_EMAIL);
}

// Which email sign-ups are offered: neither until there is a postal address for their footer (set
// it only once the tables exist), the Thursday email only once it is switched on too
export function emailOffer(): { alerts: boolean; thursday: boolean } {
  const alerts = isPostmarkEnabled() && !!env.EMAIL_POSTAL_ADDRESS;
  return { alerts, thursday: alerts && env.THURSDAY_EMAIL_ENABLED };
}

// Helper to check if the weekly Spotify playlist can run
export function isSpotifyEnabled(): boolean {
  return !!(
    env.SPOTIFY_CLIENT_ID &&
    env.SPOTIFY_CLIENT_SECRET &&
    env.SPOTIFY_REFRESH_TOKEN &&
    env.SPOTIFY_PLAYLIST_ID
  );
}

// Helper to check if outbound Clay webhook is configured
export function isClayWebhookEnabled(): boolean {
  return !!env.CLAY_WEBHOOK;
}

// Helper to check if GitHub API is configured
export function isGitHubEnabled(): boolean {
  return !!env.GITHUB_TOKEN;
}

// Facebook configuration
export const FB_CONFIG = {
  enabled: process.env.FB_ENABLED === 'true',
  useBrowserProfile: process.env.FB_USE_BROWSER_PROFILE === 'true',
  cookies: {
    c_user: process.env.FB_C_USER,
    xs: process.env.FB_XS,
    fr: process.env.FB_FR,
    datr: process.env.FB_DATR,
    sb: process.env.FB_SB,
  },
  tokens: {
    fb_dtsg: process.env.FB_DTSG,
    lsd: process.env.FB_LSD,
    jazoest: process.env.FB_JAZOEST,
    user: process.env.FB_USER,
    rev: process.env.FB_REV,
  },
  locationId: process.env.FB_LOCATION_ID || '104063499628686',
} as const;

// Helper to check if Facebook scraping is enabled and configured
// Note: Facebook scraping is disabled on Vercel due to browser/Playwright requirements
export function isFacebookEnabled(): boolean {
  return (
    (isLocalScrapeRuntime() && FB_CONFIG.enabled && FB_CONFIG.useBrowserProfile) ||
    isFacebookApiEnabled()
  );
}

// The legacy API-only helper cannot use the interactive browser session.
export function isFacebookApiEnabled(): boolean {
  return (
    isLocalScrapeRuntime() &&
    FB_CONFIG.enabled &&
    !!FB_CONFIG.cookies.c_user &&
    !!FB_CONFIG.cookies.xs &&
    !!FB_CONFIG.tokens.fb_dtsg &&
    !!FB_CONFIG.tokens.lsd
  );
}

// Helper to check if local-only scrapers should run.
// Some sources can't be scraped from Vercel: they need a real browser (patchright,
// which isn't a production dependency) or a residential IP that Cloudflare doesn't
// block. Attempting them on Vercel just burns time and reports a phantom failure,
// so they're skipped there and picked up by scripts/run-full-cron-local.ts instead.
export function isLocalScrapeRuntime(): boolean {
  return !process.env.VERCEL;
}
