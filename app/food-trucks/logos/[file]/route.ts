import { getLogoImage } from '@/lib/db/queries/foodTruckLogos';

const FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.webp$/i;

// A logo's picture. Each picture has its own id, so it never changes and can be cached for good.
export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const id = FILE.exec((await params).file)?.[1];
  const image = id ? await getLogoImage(id) : null;
  if (!image) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(image), {
    headers: {
      'Content-Type': 'image/webp',
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
}
