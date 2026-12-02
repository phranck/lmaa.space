/**
 * Turns a React id into one that is valid inside an SVG `url(#…)` reference,
 * so each decoration layer's gradients have ids of their own on the page.
 *
 * @param reactId - The id from `useId`, which may contain colons.
 * @returns The id with only letters, digits and dashes, prefixed with `lmaa-xmas-`.
 */
export function svgSafeId(reactId: string): string {
  return `lmaa-xmas-${reactId.replace(/[^a-zA-Z0-9]/g, "")}`;
}
