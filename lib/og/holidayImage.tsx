import type { ReactNode } from 'react';
import { ImageResponse } from 'next/og';
import { googleFont } from './googleFont';

export const HOLIDAY_IMAGE_SIZE = { width: 1200, height: 630 };

/** The picture a link to a holiday page shows: the page's mark, title and address in its colors. */
export async function holidayImage(look: {
  art: ReactNode;
  title: string;
  subtitle: string;
  /** "avlgo.com/christmas" */
  address: string;
  font: { family: string; weight: 400 | 700 | 900 };
  colors: { background: string; dots: string; frame: string; title: string; text: string };
}) {
  const { family, weight } = look.font;
  const { background, dots, frame, title, text } = look.colors;
  const font = await googleFont(family, weight);
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        padding: 28,
        backgroundColor: background,
        backgroundImage: `radial-gradient(circle at 25px 25px, ${dots} 3px, transparent 3px)`,
        backgroundSize: '75px 75px',
      }}
    >
      <div
        style={{
          flexGrow: 1,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          border: `4px solid ${frame}`,
        }}
      >
        {look.art}
        <div
          style={{
            marginTop: 26,
            fontFamily: font ? family : 'serif',
            fontWeight: weight,
            // The longest title still fits on one line
            fontSize: 74,
            lineHeight: 1.1,
            color: title,
          }}
        >
          {look.title}
        </div>
        <div style={{ marginTop: 14, fontSize: 34, color: text }}>{look.subtitle}</div>
        <div style={{ marginTop: 30, fontSize: 30, fontWeight: 700, color: frame }}>
          {look.address}
        </div>
      </div>
    </div>,
    {
      ...HOLIDAY_IMAGE_SIZE,
      fonts: font ? [{ name: family, data: font, weight, style: 'normal' }] : undefined,
    }
  );
}
