import { ImageResponse } from 'next/og';
import { campDates, dateTime, type CampDate } from '@/lib/camps/dates';
import { formatDate } from '@/lib/camps/display';
import { listLiveCamps } from '@/lib/db/queries/camps';
import { fraunces } from '@/lib/og/fraunces';

export const alt = 'When summer camp registration opens in Asheville, 2027';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
// Drawn fresh each hour, so a shared link shows the dates still ahead
export const revalidate = 3600;

/** The next five main day camps to open, from the hand-kept list; any camp's once few are left. */
async function nextDates(): Promise<CampDate[]> {
  let rows: CampDate[];
  try {
    rows = campDates(await listLiveCamps(), new Date()).ahead;
  } catch (error) {
    console.error('[Camps] Dates share image fell back to the committed list:', error);
    rows = campDates([], new Date()).ahead;
  }
  const openings = rows.filter((row) => row.kind === 'opens' && !row.month && !row.unsure);
  const main = openings.filter((row) => row.listed && row.type !== 'overnight');
  return (main.length >= 5 ? main : openings).slice(0, 5);
}

const short = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text;

export default async function Image() {
  const [font, dates] = await Promise.all([fraunces(), nextDates()]);

  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        background: '#f3faf6',
        padding: '52px 72px',
      }}
    >
      <div
        style={{
          fontFamily: font ? 'Fraunces' : undefined,
          fontSize: 68,
          fontWeight: 900,
          color: '#064e3b',
          lineHeight: 1.05,
          letterSpacing: -1.5,
        }}
      >
        Summer camp sign-up dates
      </div>
      <div style={{ marginTop: 10, fontSize: 32, color: '#3f5a50' }}>Asheville, summer 2027</div>
      <div style={{ display: 'flex', flexDirection: 'column', marginTop: 28 }}>
        {dates.map((row) => (
          <div
            key={row.id}
            style={{
              display: 'flex',
              alignItems: 'center',
              height: 74,
              borderTop: '2px solid #cfe6da',
            }}
          >
            <div style={{ width: 150, fontSize: 36, fontWeight: 700, color: '#047857' }}>
              {formatDate(row.date!)}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
              <div style={{ fontSize: 30, color: '#111827' }}>{short(row.name, 52)}</div>
              <div style={{ fontSize: 23, color: '#4b5563' }}>
                {short([row.what, dateTime(row)].filter(Boolean).join(', '), 70)}
              </div>
            </div>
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
