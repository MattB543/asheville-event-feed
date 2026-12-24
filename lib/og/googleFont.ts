/** A Google font for a share image, or null (the image falls back to its default font) */
export async function googleFont(family: string, weight: number): Promise<ArrayBuffer | null> {
  try {
    // Google serves a TTF (which the image renderer can read) to a plain request
    const css = await (
      await fetch(
        `https://fonts.googleapis.com/css2?family=${family.replaceAll(' ', '+')}:wght@${weight}`,
        { signal: AbortSignal.timeout(5000) }
      )
    ).text();
    const url = css.match(/url\((https:[^)]+\.ttf)\)/)?.[1];
    if (!url) return null;
    return await (await fetch(url, { signal: AbortSignal.timeout(5000) })).arrayBuffer();
  } catch (error) {
    console.error('[Share image] Font failed, using the default:', error);
    return null;
  }
}
