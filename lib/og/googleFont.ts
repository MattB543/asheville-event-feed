async function get(url: string): Promise<Response> {
  const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
  // An error page would otherwise reach the image renderer as a font
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`);
  return response;
}

/**
 * A Google font for a share image, or null when it can't be fetched. The image then falls back to
 * its default font, but only with `fonts` left undefined: an empty list means no fonts at all.
 */
export async function googleFont(family: string, weight: number): Promise<ArrayBuffer | null> {
  try {
    // Google serves a TTF (which the image renderer can read) to a plain request
    const css = await (
      await get(
        `https://fonts.googleapis.com/css2?family=${family.replaceAll(' ', '+')}:wght@${weight}`
      )
    ).text();
    const url = css.match(/url\((https:[^)]+\.ttf)\)/)?.[1];
    if (!url) return null;
    return await (await get(url)).arrayBuffer();
  } catch (error) {
    console.error('[Share image] Font failed, using the default:', error);
    return null;
  }
}
