/**
 * Where the Christmas social preview images live. `scripts/render-christmas-social-images.tsx`
 * writes them under `public/` by this name, and the layout links them.
 *
 * @param litCandles - Number of lit Advent candles the image shows, `1` to `4`.
 * @returns The image's path on the site, such as `/og-image-christmas-2.jpg`.
 */
export function christmasSocialImagePath(litCandles: number): string {
  return `/og-image-christmas-${litCandles}.jpg`;
}
