'use client';

import { useEffect, useState } from 'react';
import DiscoBallArt from './DiscoBallArt';

/** A mirrored disco ball on its string, with sparkles: the page's mark, and its badge
 * beside the header logo. With `spin` it turns, unless the visitor asks for less motion */
export default function DiscoBall({
  size = 24,
  spin = false,
  className = '',
}: {
  size?: number;
  spin?: boolean;
  className?: string;
}) {
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    if (!spin || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    let last = 0;
    const tick = (time: number) => {
      // About 30 redraws a second is smooth enough, at half the work
      if (time - last > 33) {
        last = time;
        // One full turn every 12 seconds
        setTurn((time / 12000) * Math.PI * 2);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [spin]);

  return <DiscoBallArt size={size} turn={turn} className={`shrink-0 ${className}`} />;
}
