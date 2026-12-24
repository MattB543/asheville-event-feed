import type { NextConfig } from 'next';
import { HTML_LIMITED_BOT_UA_RE } from 'next/dist/shared/lib/router/utils/html-bots';

const nextConfig: NextConfig = {
  // Googlebot gets a page's title, description and canonical inside <head>, like the crawlers
  // on Next's own list. Without this, pages with generateMetadata (events, camps, groups) stream
  // those tags into <body> for it, where they count only once Google has run the page's scripts.
  // The AI crawlers are here for the page itself: one rendered per request sends its content after
  // the loading skeleton, hidden until a script puts it in place, so a crawler that runs no scripts
  // would miss it.
  // Setting the option replaces Next's list, so this starts from it. The import is from Next's
  // internals: if an upgrade moves or renames it, the build fails on this line (no module, or
  // `.source` of undefined) rather than shipping without the list.
  htmlLimitedBots: new RegExp(
    `${HTML_LIMITED_BOT_UA_RE.source}|Googlebot|GPTBot|OAI-SearchBot|ChatGPT-User|ClaudeBot|Claude-Web|PerplexityBot|meta-externalagent`,
    'i'
  ),
  async rewrites() {
    return [
      {
        source: '/avl-data/static/:path*',
        destination: 'https://us-assets.i.posthog.com/static/:path*',
      },
      {
        source: '/avl-data/:path*',
        destination: 'https://us.i.posthog.com/:path*',
      },
    ];
  },
  async redirects() {
    return [
      {
        // Top 30's address before it had its own page. The other parameters come along
        source: '/events',
        has: [{ type: 'query', key: 'tab', value: 'top30' }],
        destination: '/events/top30',
        permanent: true,
      },
    ];
  },
  skipTrailingSlashRedirect: true,
  images: {
    // The 4h default re-transformed popular images every 4h on each crawler pass (88% of
    // transformations in an Oct 2026 sample). A week removes nearly all of that while bounding
    // how long a changed source image, or a poster taken down, can still be served from the
    // optimizer cache. Sooner: `vercel cache dangerously-delete --srcimg <url>`
    minimumCacheTTL: 60 * 60 * 24 * 7,
    remotePatterns: [
      {
        // Allow any HTTPS image
        protocol: 'https',
        hostname: '**',
      },
      {
        // Allow any HTTP image (some sources like Squarespace use http)
        protocol: 'http',
        hostname: '**',
      },
    ],
  },
  // Exclude patchright/playwright from bundling - they use native modules
  // and must be loaded dynamically at runtime
  serverExternalPackages: [
    'patchright',
    'patchright-core',
    'playwright',
    'playwright-core',
    'playwright-extra',
    'puppeteer-extra-plugin-stealth',
  ],
};

export default nextConfig;
