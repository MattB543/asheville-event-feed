import { afterEach, describe, expect, it, vi } from 'vitest';
import { googleFont } from './googleFont';
import { holidayImage } from './holidayImage';

const CSS = 'src: url(https://fonts.gstatic.com/s/font.ttf) format("truetype")';
const PNG = [0x89, 0x50, 0x4e, 0x47];
const realFetch = globalThis.fetch;

/** Answers Google's stylesheet, then its font file, with these responses */
const google = (css: Response, font: Response) =>
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith('https://fonts.googleapis.com')) return Promise.resolve(css);
    if (url.startsWith('https://fonts.gstatic.com')) return Promise.resolve(font);
    return realFetch(input, init);
  });

describe('the picture for a shared holiday page', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('takes no error page for a font', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    google(new Response(CSS), new Response('<html>Busy</html>', { status: 503 }));
    expect(await googleFont('Fraunces', 900)).toBeNull();
    google(new Response(CSS, { status: 500 }), new Response('font'));
    expect(await googleFont('Fraunces', 900)).toBeNull();
    google(new Response(CSS), new Response('font'));
    expect(await googleFont('Fraunces', 900)).toHaveProperty('byteLength', 4);
  });

  it('is still drawn when its font can’t be fetched', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    google(new Response('', { status: 503 }), new Response('', { status: 503 }));
    const image = await holidayImage({
      art: null,
      title: 'Christmas in Asheville',
      subtitle: 'Lights and carols',
      address: 'avlgo.com/christmas',
      font: { family: 'Bodoni Moda', weight: 700 },
      colors: { background: '#000', dots: '#111', frame: '#222', title: '#fff', text: '#eee' },
    });
    const bytes = new Uint8Array(await image.arrayBuffer());
    expect([...bytes.slice(0, 4)]).toEqual(PNG);
  });
});
