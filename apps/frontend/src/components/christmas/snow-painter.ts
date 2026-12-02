import { paintSnowStrip } from "./snow-bank-shading";
import { SNOW_HANG_HEIGHT, SNOW_STRIP_HEIGHT, type SnowColumn } from "./snow-bank-shape";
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

/** Height of the bank's strip in CSS pixels: the bank above the hero's bottom edge and the snow hanging below it. */
const STRIP_HEIGHT = SNOW_STRIP_HEIGHT + SNOW_HANG_HEIGHT;

/** The bank drawn as a strip along the hero's bottom edge, painted anew from time to time and drawn every frame. */
export interface SnowBankLayer {
  /**
   * Sizes the strip for the hero.
   *
   * @param width - Width of the hero in CSS pixels.
   * @param scale - Device pixels per CSS pixel.
   */
  fit(width: number, scale: number): void;
  /**
   * Paints the bank into the strip.
   *
   * @param columnAt - The snow at a position in CSS pixels from the hero's left edge.
   */
  paint(columnAt: (x: number) => SnowColumn): void;
  /**
   * Draws the strip onto the snow canvas.
   *
   * @param context - The snow canvas, scaled to CSS pixels.
   * @param height - Height of the hero in CSS pixels, where its bottom edge lies on the canvas.
   */
  draw(context: CanvasRenderingContext2D, height: number): void;
}

/**
 * Creates the bank's strip on a canvas of its own. Painting shades every pixel,
 * so it runs less often than the frames, which only copy the strip.
 *
 * @returns The layer, empty until it is fitted.
 */
export function createSnowBankLayer(): SnowBankLayer {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  let strip: ImageData | null = null;
  let width = 0;
  let scale = 1;
  return {
    fit(newWidth, newScale) {
      width = newWidth;
      scale = newScale;
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.round(STRIP_HEIGHT * scale);
      strip = context?.createImageData(canvas.width, canvas.height) ?? null;
    },
    paint(columnAt) {
      if (!context || !strip) return;
      paintSnowStrip(strip, scale, SNOW_HANG_HEIGHT, columnAt);
      context.putImageData(strip, 0, 0);
    },
    draw(target, height) {
      target.drawImage(canvas, 0, height - SNOW_STRIP_HEIGHT, width, STRIP_HEIGHT);
    },
  };
}
