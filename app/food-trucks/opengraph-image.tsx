import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ImageResponse } from 'next/og';
import { planDay } from '@/components/food-trucks/dayPlan';
import { CUISINES } from '@/components/food-trucks/food';
import { getFoodTrucksData } from '@/lib/db/queries/foodTrucks';
import { easternNow } from '@/lib/food-trucks/hours';
import { fraunces } from '@/lib/og/fraunces';

export const alt = 'Asheville food trucks: who’s out today and where';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
// Drawn fresh each hour so the count in a shared link stays close
export const revalidate = 3600;

const STRIPE = 60;
const CUISINES_SHOWN = [
  'Mexican & Latin',
  'Burgers & American',
  'Pizza & Italian',
  'Asian & Indian',
  'BBQ & Southern',
  'Sweets & Bakery',
] as const;

/** An emoji from public/, inline, since the image renderer can't fetch the site's own files */
const emoji = (name: string) =>
  `data:image/svg+xml;base64,${readFileSync(
    path.join(process.cwd(), `public/food-trucks/food/${name}.svg`)
  ).toString('base64')}`;

async function truckCount(): Promise<number | null> {
  try {
    const now = easternNow();
    return planDay(await getFoodTrucksData(), now.date, now).truckCount;
  } catch (error) {
    console.error('[Food trucks] Share image count failed:', error);
    return null;
  }
}

export default async function Image() {
  const [font, count] = await Promise.all([fraunces(), truckCount()]);

  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        background: '#fff8f0',
      }}
    >
      {/* The page's awning: stripes, each ending in a scallop */}
      <div style={{ display: 'flex' }}>
        {Array.from({ length: 1200 / STRIPE }, (_, index) => (
          <div
            key={index}
            style={{
              width: STRIPE,
              height: 70,
              background: index % 2 ? '#fdf0eb' : '#d4623c',
              borderBottomLeftRadius: STRIPE / 2,
              borderBottomRightRadius: STRIPE / 2,
            }}
          />
        ))}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', padding: '44px 80px 0' }}>
        <div
          style={{
            fontFamily: font ? 'Fraunces' : undefined,
            fontSize: 132,
            fontWeight: 900,
            color: '#1f1410',
            lineHeight: 1,
            letterSpacing: -3,
          }}
        >
          Food trucks
        </div>
        <div style={{ marginTop: 22, fontSize: 40, color: '#5b4a40' }}>
          Who’s out in Asheville today, nearest first
        </div>
        {count !== null && count > 0 && (
          <div style={{ display: 'flex', marginTop: 26 }}>
            <div
              style={{
                padding: '10px 26px',
                borderRadius: 999,
                background: '#d1fae5',
                color: '#065f46',
                fontSize: 32,
                fontWeight: 700,
              }}
            >
              {`${count} ${count === 1 ? 'truck' : 'trucks'} out today`}
            </div>
          </div>
        )}
      </div>

      <div
        style={{
          display: 'flex',
          gap: 28,
          position: 'absolute',
          left: 80,
          bottom: 48,
        }}
      >
        {CUISINES_SHOWN.map((cuisine) => (
          <div
            key={cuisine}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 118,
              height: 118,
              borderRadius: 59,
              background: CUISINES[cuisine].tile,
            }}
          >
            <img src={emoji(CUISINES[cuisine].food)} width={74} height={74} alt="" />
          </div>
        ))}
      </div>
    </div>,
    {
      ...size,
      fonts: font ? [{ name: 'Fraunces', data: font, weight: 900, style: 'normal' }] : undefined,
    }
  );
}
