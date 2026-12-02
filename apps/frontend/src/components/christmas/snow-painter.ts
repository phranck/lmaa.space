import { BANK_COLUMN_WIDTH, type SnowBank } from "./snow-bank";
import type { Flake } from "./snowfall";

/** Edge length of a flake sprite in device pixels; large enough for the biggest soft flake on a 2x screen. */
const SPRITE_SIZE = 32;

/** Where a crisp flake's sprite starts fading, as a share of its radius. Its edge stays one pixel soft so it is not jagged. */
const CRISP_FADE_FROM = 0.75;

/** How far a soft flake's sprite stays nearly opaque, as a share of its radius. */
const SOFT_CORE = 0.3;

/** Opacity of a soft flake's sprite at the end of its core. */
const SOFT_CORE_OPACITY = 0.85;

/** How much wider a soft flake is drawn than its diameter, in CSS pixels per pixel of diameter beyond `2`; the fade takes the extra width, so it reads as blur. */
const SOFT_SPREAD = 1;

/** Diameter beyond which a soft flake spreads, in CSS pixels. */
const SOFT_SPREAD_FROM = 2;

/** Color of the bank's surface, fresh snow catching the light. */
const BANK_TOP_COLOR = "rgb(255 255 255 / 0.96)";

/** Color of the bank at the hero's bottom edge, snow in its own shade. */
const BANK_BOTTOM_COLOR = "rgb(206 219 236 / 0.96)";

/** Color of the bright rim along the bank's surface. */
const BANK_RIM_COLOR = "rgb(255 255 255 / 0.9)";

/** Width of the bank's rim in CSS pixels. */
const BANK_RIM_WIDTH = 1;

/** The two sprites a flake is drawn with. */
export interface FlakeSprites {
  /** A white disc with a thin soft edge, for a flake in focus. */
  readonly crisp: HTMLCanvasElement;
  /** A white disc that fades from its middle, for a flake nearer than the focus. */
  readonly soft: HTMLCanvasElement;
}

/**
 * Paints one flake sprite: a white disc with a radial fade.
 *
 * @param fade - Color stops from the middle (`0`) to the edge (`1`), as offset and opacity.
 * @returns A canvas of {@link SPRITE_SIZE} pixels holding the disc.
 */
function paintSprite(fade: readonly (readonly [number, number])[]): HTMLCanvasElement {
  const sprite = document.createElement("canvas");
  sprite.width = SPRITE_SIZE;
  sprite.height = SPRITE_SIZE;
  const context = sprite.getContext("2d");
  if (!context) return sprite;
  const middle = SPRITE_SIZE / 2;
  const gradient = context.createRadialGradient(middle, middle, 0, middle, middle, middle);
  for (const [offset, opacity] of fade)
    gradient.addColorStop(offset, `rgb(255 255 255 / ${opacity})`);
  context.fillStyle = gradient;
  context.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
  return sprite;
}

/**
 * Paints the sprites once, so a frame draws each flake as one image copy.
 *
 * @returns The crisp and the soft sprite.
 */
export function createFlakeSprites(): FlakeSprites {
  return {
    crisp: paintSprite([
      [0, 1],
      [CRISP_FADE_FROM, 1],
      [1, 0],
    ]),
    soft: paintSprite([
      [0, 1],
      [SOFT_CORE, SOFT_CORE_OPACITY],
      [1, 0],
    ]),
  };
}

/**
 * Draws a flake at a position.
 *
 * @param context - The snow canvas, scaled to CSS pixels.
 * @param sprites - The flake sprites.
 * @param flake - The flake, falling or lying on the bank.
 * @param x - Its center across the hero, in CSS pixels.
 * @param y - Its center down the hero, in CSS pixels.
 * @param fade - Share of its opacity it shows, from `0` (gone) to `1` (all of it); a lying flake fades as it merges into the bank.
 */
export function drawFlake(
  context: CanvasRenderingContext2D,
  sprites: FlakeSprites,
  flake: Flake,
  x: number,
  y: number,
  fade: number,
): void {
  const diameter = flake.radius * 2;
  const size = flake.soft ? diameter + (diameter - SOFT_SPREAD_FROM) * SOFT_SPREAD : diameter;
  context.globalAlpha = flake.opacity * fade;
  context.drawImage(
    flake.soft ? sprites.soft : sprites.crisp,
    x - size / 2,
    y - size / 2,
    size,
    size,
  );
  context.globalAlpha = 1;
}

/**
 * Traces the bank's surface from the left edge to the right as a smooth
 * curve through the middles of its columns.
 *
 * @param context - The snow canvas, with a path begun.
 * @param depths - The bank's column depths.
 * @param height - Height of the hero in CSS pixels.
 */
function traceSurface(
  context: CanvasRenderingContext2D,
  depths: Float32Array,
  height: number,
): void {
  const surface = (index: number) => height - depths[index];
  const center = (index: number) => (index + 0.5) * BANK_COLUMN_WIDTH;
  context.lineTo(0, surface(0));
  for (let index = 0; index < depths.length - 1; index += 1) {
    context.quadraticCurveTo(
      center(index),
      surface(index),
      (center(index) + center(index + 1)) / 2,
      (surface(index) + surface(index + 1)) / 2,
    );
  }
  context.lineTo(depths.length * BANK_COLUMN_WIDTH, surface(depths.length - 1));
}

/**
 * Draws the bank along the hero's bottom edge: white at its surface, shading
 * to a cool blue toward the bottom, with a bright rim along the top.
 *
 * @param context - The snow canvas, scaled to CSS pixels.
 * @param bank - The bank.
 * @param height - Height of the hero in CSS pixels.
 */
export function drawSnowBank(
  context: CanvasRenderingContext2D,
  bank: SnowBank,
  height: number,
): void {
  const { depths } = bank;
  const deepest = depths.reduce((deepestSoFar, depth) => Math.max(deepestSoFar, depth), 0);
  if (deepest === 0) return;
  const right = depths.length * BANK_COLUMN_WIDTH;

  // The shade spans the bank as deep as it is, so a thin first layer is white
  // rather than the blue of a full bank's bottom.
  const shade = context.createLinearGradient(0, height - deepest, 0, height);
  shade.addColorStop(0, BANK_TOP_COLOR);
  shade.addColorStop(1, BANK_BOTTOM_COLOR);
  context.beginPath();
  context.moveTo(0, height);
  traceSurface(context, depths, height);
  context.lineTo(right, height);
  context.closePath();
  context.fillStyle = shade;
  context.fill();

  context.beginPath();
  context.moveTo(0, height - depths[0]);
  traceSurface(context, depths, height);
  context.strokeStyle = BANK_RIM_COLOR;
  context.lineWidth = BANK_RIM_WIDTH;
  context.stroke();
}
