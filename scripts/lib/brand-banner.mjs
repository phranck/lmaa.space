/**
 * The pieces every image showing the LMAA marks over a photograph is built
 * from: the drawings in `packages/ui/src/assets/marks`, the brand colors, and
 * the banner, a photograph under the hero's veil with the wordmark, a fading
 * gold line and the claim. `scripts/render-brand-images.mjs` renders the brand
 * images with it, and `apps/frontend/scripts/render-christmas-social-images.tsx`
 * the Christmas social preview images.
 */

import { readFile } from "node:fs/promises";

const MARKS = new URL("../../packages/ui/src/assets/marks/", import.meta.url);

/*
 * The themes' colors, written out because librsvg, which sharp draws SVG with,
 * reads no `oklch()`, and these images stand outside any theme. The gold is
 * `--ds-color-brand-500` in `packages/shared/styles/tokens.css`; ink and paper
 * are `--ds-color-ink` and `--ds-color-paper` in
 * `apps/frontend/src/styles/global.css`.
 */
export const GOLD = "#cea836";
export const INK = "#0f0f0f";
export const PAPER = "#f4efe6";

/*
 * A banner's photograph lies under the veil the home page's head lays over its
 * photographs, `--ds-photo-veil` in `global.css`. The claim takes the hero's
 * light grey, `--ds-photo-text-muted`, with its last word in gold.
 */
const PHOTO_VEIL = "#0c0a09";
const PHOTO_VEIL_OPACITY = 0.7;
export const PHOTO_TEXT = "#e7e5e4";

/*
 * A gold line, fading out at both ends, stands between the wordmark and the
 * claim, as it does between the large parts of the site.
 */
const RULE_THICKNESS = 2;

/*
 * Stacked: the wordmark over the line over the claim, centered as one block,
 * in the proportions of the approved proposal. The claim's letters run 1.263
 * times as wide as the wordmark, the gap between the two is 0.172 of the
 * wordmark's width with the line in its middle, and the line runs 1.067 times
 * as wide as the claim. Both drawings are boxed by their own ink.
 */
export const STACK = { claimShare: 1.263, gapShare: 0.172, ruleShare: 1.067 };

/*
 * In a row: the wordmark, the line turned upright, and the claim, all on the
 * middle line. Mastodon's web view shows a header only as a strip 120 to 160
 * px tall cut from its middle, so a stacked block would lose its top and its
 * foot there. The claim runs 1.164 times as wide as the wordmark, each gap is
 * 0.1 of the wordmark's width, and the line is 0.34 of the image tall.
 */
export const ROW = { claimShare: 1.164, gapShare: 0.1, ruleHeightShare: 0.34 };

/** The social preview image: its size, the width of its wordmark, and the stacked arrangement. */
export const SOCIAL_IMAGE = { width: 1200, height: 630, wordmarkWidth: 552, arrangement: STACK };

/**
 * A drawing from the marks folder, split into its viewBox and its content so
 * that it can be placed inside another SVG.
 *
 * @param {string} name - The file name, such as `lmaa-icon.svg`.
 * @returns {Promise<{viewBox: number[], content: string}>} The viewBox as
 *   x, y, width and height, and the markup between the svg tags.
 */
export async function readDrawing(name) {
  const source = await readFile(new URL(name, MARKS), "utf8");
  const match = source.match(/<svg[^>]*viewBox="([^"]+)"[^>]*>([\s\S]*)<\/svg>/);
  if (!match) throw new Error(`${name} has no svg element with a viewBox`);
  return { viewBox: match[1].split(/\s+/).map(Number), content: match[2] };
}

/**
 * A drawing placed at a width, its height following from its own proportion.
 *
 * @param {{viewBox: number[], content: string}} drawing - The drawing.
 * @param {number} x - Left edge in the outer image.
 * @param {number} y - Top edge in the outer image.
 * @param {number} width - Width in the outer image.
 * @param {string} color - The color `currentColor` resolves to inside it.
 * @returns {string} A nested svg element.
 */
export function place(drawing, x, y, width, color) {
  const [, , viewWidth, viewHeight] = drawing.viewBox;
  const height = (width * viewHeight) / viewWidth;
  return `<svg x="${x}" y="${y}" width="${width}" height="${height}" viewBox="${drawing.viewBox.join(" ")}" color="${color}">${drawing.content}</svg>`;
}

/**
 * The height a drawing takes at a width.
 *
 * @param {{viewBox: number[]}} drawing - The drawing.
 * @param {number} width - The width it is placed at.
 */
export function heightAt(drawing, width) {
  return (width * drawing.viewBox[3]) / drawing.viewBox[2];
}

/**
 * A style rule that fills the llama's head, the path `lmaa-icon-head` that the
 * icon and the wordmark carry unfilled. A stroke of one unit closes the seam
 * between the head and the edge of its cut-out, which would otherwise show
 * the ground as a hairline around it.
 *
 * @param {string} color - The head's color.
 * @returns {string} A CSS rule.
 */
export function headFill(color) {
  return `.lmaa-icon-head { fill: ${color}; stroke: ${color}; stroke-width: 1px; }`;
}

/**
 * A banner: the shop window under its veil, and over it the wordmark in gold,
 * the fading line and the claim in light grey with its last word in gold,
 * stacked or in a row as the layout says.
 *
 * @param {typeof SOCIAL_IMAGE} layout - Size of the image, width of the wordmark and arrangement.
 * @param {number} cornerRadius - Radius of the corners cut out of it, or 0.
 * @param {{viewBox: number[], content: string}} wordmark - The wordmark drawing.
 * @param {{viewBox: number[], content: string}} claim - The claim drawing.
 * @param {string} photo - The photograph as a `data:` address, embedded so the
 *   SVG that sharp draws depends on no file beside it.
 * @returns {string} A complete SVG document.
 */
export function bannerSvg(layout, cornerRadius, wordmark, claim, photo) {
  const { width, height } = layout;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">`,
    "<defs>",
    `<clipPath id="frame"><rect width="${width}" height="${height}" rx="${cornerRadius}"/></clipPath>`,
    fadingGradient("rule-across", "x2"),
    fadingGradient("rule-down", "y2"),
    "</defs>",
    `<style>#highlight { color: ${GOLD}; }</style>`,
    `<g clip-path="url(#frame)">`,
    `<image href="${photo}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice"/>`,
    `<rect width="${width}" height="${height}" fill="${PHOTO_VEIL}" fill-opacity="${PHOTO_VEIL_OPACITY}"/>`,
    "</g>",
    ...(layout.arrangement === ROW
      ? rowMarks(layout, wordmark, claim)
      : stackMarks(layout, wordmark, claim)),
    "</svg>",
  ].join("\n");
}

/**
 * A gradient in gold that is clear at both ends and full in the middle, for
 * the line between the wordmark and the claim.
 *
 * @param {string} id - The gradient's id.
 * @param {"x2" | "y2"} direction - `x2` to run across, `y2` to run down.
 * @returns {string} A linearGradient element.
 */
function fadingGradient(id, direction) {
  const end = direction === "x2" ? 'x2="1" y2="0"' : 'x2="0" y2="1"';
  return [
    `<linearGradient id="${id}" x1="0" y1="0" ${end}>`,
    `<stop offset="0" stop-color="${GOLD}" stop-opacity="0"/>`,
    `<stop offset="0.5" stop-color="${GOLD}"/>`,
    `<stop offset="1" stop-color="${GOLD}" stop-opacity="0"/>`,
    "</linearGradient>",
  ].join("");
}

/**
 * The wordmark over the line over the claim, centered as one block across the
 * image, and down it around `layout.middle`, or the image's middle without one.
 *
 * @param {typeof SOCIAL_IMAGE & {middle?: number}} layout - Size of the image, width of the wordmark, and optionally the height the block centers on.
 * @param {{viewBox: number[], content: string}} wordmark - The wordmark drawing.
 * @param {{viewBox: number[], content: string}} claim - The claim drawing.
 * @returns {string[]} The elements, in drawing order.
 */
function stackMarks(layout, wordmark, claim) {
  const { width, height, wordmarkWidth, middle = height / 2 } = layout;
  const claimWidth = wordmarkWidth * STACK.claimShare;
  const gap = wordmarkWidth * STACK.gapShare;
  const ruleWidth = claimWidth * STACK.ruleShare;
  const wordmarkHeight = heightAt(wordmark, wordmarkWidth);
  const top = middle - (wordmarkHeight + gap + heightAt(claim, claimWidth)) / 2;
  return [
    place(wordmark, (width - wordmarkWidth) / 2, top, wordmarkWidth, GOLD),
    `<rect x="${(width - ruleWidth) / 2}" y="${top + wordmarkHeight + (gap - RULE_THICKNESS) / 2}" width="${ruleWidth}" height="${RULE_THICKNESS}" fill="url(#rule-across)"/>`,
    place(claim, (width - claimWidth) / 2, top + wordmarkHeight + gap, claimWidth, PHOTO_TEXT),
  ];
}

/**
 * The wordmark, the upright line and the claim in one row on the middle line.
 *
 * @param {typeof PROFILE_HEADER} layout - Size of the image and width of the wordmark.
 * @param {{viewBox: number[], content: string}} wordmark - The wordmark drawing.
 * @param {{viewBox: number[], content: string}} claim - The claim drawing.
 * @returns {string[]} The elements, in drawing order.
 */
function rowMarks(layout, wordmark, claim) {
  const { width, height, wordmarkWidth } = layout;
  const claimWidth = wordmarkWidth * ROW.claimShare;
  const gap = wordmarkWidth * ROW.gapShare;
  const ruleHeight = height * ROW.ruleHeightShare;
  const left = (width - wordmarkWidth - 2 * gap - RULE_THICKNESS - claimWidth) / 2;
  const ruleX = left + wordmarkWidth + gap;
  return [
    place(wordmark, left, (height - heightAt(wordmark, wordmarkWidth)) / 2, wordmarkWidth, GOLD),
    `<rect x="${ruleX}" y="${(height - ruleHeight) / 2}" width="${RULE_THICKNESS}" height="${ruleHeight}" fill="url(#rule-down)"/>`,
    place(
      claim,
      ruleX + RULE_THICKNESS + gap,
      (height - heightAt(claim, claimWidth)) / 2,
      claimWidth,
      PHOTO_TEXT,
    ),
  ];
}
