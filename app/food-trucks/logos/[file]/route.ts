import { getLogoImage } from '@/lib/db/queries/foodTruckLogos';

const FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.webp$/i;

// A logo's picture. Each has its own id, so a live one never changes and can be cached for good.
// One still waiting isn't cached, since it may be rejected.
export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const id = FILE.exec((await params).file)?.[1];
  const logo = id ? await getLogoImage(id) : null;
  if (!logo) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(logo.image), {
    headers: {
      'Content-Type': 'image/webp',
      // Vercel's CDN keeps it only with s-maxage
      'Cache-Control': logo.live
        ? 'public, max-age=31536000, s-maxage=31536000, immutable'
        : 'private, no-store',
    },
  });
}
