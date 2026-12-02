/**
 * The snow that settles on the hero's bottom edge: a row of columns, each with
 * its depth, which grows as flakes land and slides into a natural slope.
 */

/** Width of one column of the bank, in CSS pixels. Narrower columns give a finer surface and cost more per frame. */
export const BANK_COLUMN_WIDTH = 2;

/**
 * Deepest the bank grows, in CSS pixels. Snow landing on a full column is
 * lost. The hanging stars under the hero search end 40px above the hero's
 * bottom edge, so the bank stays clear of them.
 */
export const BANK_MAX_DEPTH = 28;

/**
 * Steepest step between neighboring columns the snow holds without sliding, in
 * pixels. At `0.15` over a column of 2px the slope stays under 5°, so the
 * heaps of single flakes level into the gentle waves of fresh snow.
 */
const REPOSE_STEP = 0.15;

/** Share of a step's excess over {@link REPOSE_STEP} that slides to the lower column in one settling pass, from `0` (none) to `0.5` (level at once). */
const SLIDE_SHARE = 0.25;

/** The bank: its columns' depths, from left to right. */
export interface SnowBank {
  /** Depth of each column in CSS pixels, from `0` (bare) to {@link BANK_MAX_DEPTH}. */
  readonly depths: Float32Array;
}

/**
 * Number of columns that cover a width.
 *
 * @param width - Width of the hero in CSS pixels, `0` or more.
 * @returns At least one column, so a bank always has a surface.
 */
function columnCount(width: number): number {
  return Math.max(1, Math.ceil(width / BANK_COLUMN_WIDTH));
}

/**
 * Creates a bare bank for a width.
 *
 * @param width - Width of the hero in CSS pixels.
 * @returns A bank whose every column has depth `0`.
 */
export function createSnowBank(width: number): SnowBank {
  return { depths: new Float32Array(columnCount(width)) };
}

/**
 * Fits a bank to a new width, keeping its shape: each new column takes the
 * depth of the old column at the same share of the width.
 *
 * @param bank - The bank as it is.
 * @param width - The new width in CSS pixels.
 * @returns The same bank when the column count is unchanged, otherwise a new one.
 */
export function resizeSnowBank(bank: SnowBank, width: number): SnowBank {
  const count = columnCount(width);
  const previous = bank.depths;
  if (count === previous.length) return bank;
  const depths = new Float32Array(count);
  for (let index = 0; index < count; index += 1) {
    depths[index] =
      previous[Math.min(previous.length - 1, Math.floor((index * previous.length) / count))];
  }
  return { depths };
}

/**
 * Depth of the bank under a horizontal position.
 *
 * @param bank - The bank.
 * @param x - Position in CSS pixels from the hero's left edge. Positions outside the hero read the nearest edge column.
 * @returns Depth in CSS pixels.
 */
export function bankDepthAt(bank: SnowBank, x: number): number {
  const { depths } = bank;
  const index = Math.floor(x / BANK_COLUMN_WIDTH);
  return depths[Math.min(depths.length - 1, Math.max(0, index))];
}

/**
 * Lays a landed flake's snow onto the bank, heaped in the middle of its
 * footprint and thinning toward the sides. Columns that reach
 * {@link BANK_MAX_DEPTH} take no more, and snow beyond the hero's edges is lost.
 *
 * @param bank - The bank, changed in place.
 * @param x - Where the flake landed, in CSS pixels from the left edge.
 * @param radius - Half the width of the footprint in CSS pixels; footprints narrower than a column cover one column.
 * @param volume - Snow the flake brings, in square CSS pixels of bank cross section.
 */
export function depositSnow(bank: SnowBank, x: number, radius: number, volume: number): void {
  const { depths } = bank;
  const reach = Math.max(radius, BANK_COLUMN_WIDTH);
  const first = Math.floor((x - reach) / BANK_COLUMN_WIDTH);
  const last = Math.floor((x + reach) / BANK_COLUMN_WIDTH);
  const weights: number[] = [];
  let total = 0;
  for (let index = first; index <= last; index += 1) {
    const center = (index + 0.5) * BANK_COLUMN_WIDTH;
    const weight = Math.max(0, 1 - Math.abs(center - x) / (reach + BANK_COLUMN_WIDTH));
    weights.push(weight);
    total += weight;
  }
  if (total === 0) return;
  weights.forEach((weight, offset) => {
    const index = first + offset;
    if (index < 0 || index >= depths.length) return;
    const added = (volume * weight) / total / BANK_COLUMN_WIDTH;
    depths[index] = Math.min(BANK_MAX_DEPTH, depths[index] + added);
  });
}

/**
 * Lets the snow slide once: wherever a column stands more than
 * {@link REPOSE_STEP} above its neighbor, part of the excess moves over. Run
 * every frame, this turns the heaps of single flakes into a soft drift. No
 * snow is gained or lost.
 *
 * @param bank - The bank, changed in place.
 */
export function settleSnowBank(bank: SnowBank): void {
  const { depths } = bank;
  for (let index = 0; index < depths.length - 1; index += 1) {
    const step = depths[index] - depths[index + 1];
    const excess = Math.abs(step) - REPOSE_STEP;
    if (excess <= 0) continue;
    const slide = excess * SLIDE_SHARE * Math.sign(step);
    depths[index] -= slide;
    depths[index + 1] += slide;
  }
}
