import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';
import Providers from '@/components/Providers';
import { JsonLd } from '@/components/JsonLd';
import { SITE_DESCRIPTION, SITE_NAME, SITE_OPEN_GRAPH, SITE_TITLE, SITE_URL } from '@/lib/seo/site';
import { SeasonProvider } from '@/components/seasonal/useSeason';
import { EmailOfferProvider } from '@/components/emails/EmailOffer';
import { emailOffer } from '@/lib/config/env';
import { getSeasons } from '@/lib/db/queries/seasonSettings';
import { feedFilteredScript } from '@/lib/events/feedFiltered';
import { getTodayStringEastern } from '@/lib/utils/timezone';

const inter = Inter({ subsets: ['latin'] });

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),

  // Basic metadata
  title: {
    default: SITE_TITLE,
    template: `%s | ${SITE_NAME}`,
  },
  description: SITE_DESCRIPTION,
  keywords: [
    'Asheville events',
    'Asheville NC events',
    'things to do in Asheville',
    'Asheville concerts',
    'Asheville festivals',
    'Asheville calendar',
    'AVL events',
    'Asheville nightlife',
    'Asheville live music',
    'Asheville food events',
    'Asheville outdoor activities',
    'Western NC events',
    'Blue Ridge events',
    'Asheville weekend events',
    'Asheville today',
  ],
  authors: [{ name: 'Matt Brooks', url: 'https://mattbrooks.xyz' }],
  creator: 'Brooks Solutions, LLC',
  publisher: 'Brooks Solutions, LLC',

  // Favicon and icons
  icons: {
    icon: [
      { url: '/avlgo_favicon.ico', sizes: '32x32' },
      { url: '/favicon-192.png', type: 'image/png', sizes: '192x192' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
  },

  // Open Graph (Facebook, LinkedIn, etc.). No url or canonical here: pages that set
  // neither would inherit them and declare the homepage as their URL.
  openGraph: SITE_OPEN_GRAPH,

  // Twitter Card
  twitter: {
    card: 'summary_large_image',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: ['/avlgo-og.png'],
    creator: '@mattbrooksxyz',
  },

  // Robots
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },

  // Verification (add your IDs when you have them)
  // verification: {
  //   google: "your-google-verification-code",
  //   yandex: "your-yandex-verification-code",
  // },

  // App-specific
  applicationName: SITE_NAME,
  category: 'events',

  // Additional metadata
  other: {
    'geo.region': 'US-NC',
    'geo.placename': 'Asheville',
    'geo.position': '35.5951;-82.5515',
    ICBM: '35.5951, -82.5515',
  },
};

export const viewport: Viewport = {
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#0871aa' },
    { media: '(prefers-color-scheme: dark)', color: '#0a0a0a' },
  ],
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
};

// Inline script to prevent flash of wrong theme (runs before body renders)
const themeScript = `
  (function() {
    try {
      var theme = localStorage.getItem('theme');
      if (theme === 'dark' || (!theme && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
        document.documentElement.classList.add('dark');
      }
    } catch (e) {}
  })();
`;

// Rolls which of the header's four rotating pages gets the tab on this page load (ROTATING in
// components/EventTabSwitcher.tsx). All four are in the HTML and globals.css hides the three
// that lost, so this must run before first paint or the tab would visibly swap.
// Food trucks (3) keeps the tab for everyone through January 6, 2027 Eastern, then the roll is back.
const FOOD_TRUCKS_TAB_UNTIL = Date.parse('2027-01-07T00:00:00-05:00');
const navPickScript = `document.documentElement.dataset.navPick = Date.now() < ${FOOD_TRUCKS_TAB_UNTIL} ? 3 : Math.floor(Math.random() * 4);`;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <script dangerouslySetInnerHTML={{ __html: navPickScript }} />
        <script dangerouslySetInnerHTML={{ __html: feedFilteredScript }} />
        <JsonLd />
      </head>
      <body className={inter.className}>
        {/* The one date the page renders with; useSeason hydrates from it */}
        <SeasonProvider today={getTodayStringEastern()} seasons={await getSeasons()}>
          {/* Read here on the server, so a change takes effect with the next deploy */}
          <EmailOfferProvider offer={emailOffer()}>
            <Providers>{children}</Providers>
          </EmailOfferProvider>
        </SeasonProvider>
      </body>
    </html>
  );
}
