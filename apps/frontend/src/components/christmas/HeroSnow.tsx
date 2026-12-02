import "@/styles/christmas.css";
import { type Range, randomInRange, seededRandom } from "./seeded-random";

/** Number of flakes over the hero. */
const FLAKE_COUNT = 70;

/** Seed of the flakes' draw, so the snow looks the same on every visit. */
const SNOW_SEED = 17;

/** Diameter of a flake in pixels. */
const FLAKE_SIZE: Range = [1.2, 3.8];

/** Diameter from which a flake is blurred, as if nearer than the focus. */
const BLUR_FROM_SIZE = 2;

/** Blur per pixel of diameter beyond {@link BLUR_FROM_SIZE}, in pixels. */
const BLUR_PER_PIXEL = 0.5;

/** Opacity of a flake, from `0` (invisible) to `1` (solid white). */
const FLAKE_OPACITY: Range = [0.4, 0.85];

/** Seconds a flake takes to fall through the hero. */
const FALL_DURATION: Range = [10, 22];

/** Seconds of one sideways drift, there or back. */
const DRIFT_DURATION: Range = [2, 4];

/** Percent of the hero's width, the range a flake starts across. */
const ACROSS_PERCENT: Range = [0, 100];

/** One flake as drawn. */
interface Flake {
  /** Horizontal start, in percent of the hero's width. */
  readonly left: number;
  /** Diameter in pixels. */
  readonly size: number;
  /** Opacity from `0` to `1`. */
  readonly opacity: number;
  /** Blur radius in pixels; `0` for a flake in focus. */
  readonly blur: number;
  /** Seconds of one fall. */
  readonly fall: number;
  /** Start offset of the fall in seconds; negative, so the hero is already snowing on load. */
  readonly delay: number;
  /** Seconds of one sideways drift. */
  readonly drift: number;
}

/**
 * Draws the flakes once, for every visit alike.
 *
 * @returns {@link FLAKE_COUNT} flakes.
 */
function drawFlakes(): Flake[] {
  const random = seededRandom(SNOW_SEED);
  return Array.from({ length: FLAKE_COUNT }, () => {
    const size = randomInRange(random, FLAKE_SIZE);
    const fall = randomInRange(random, FALL_DURATION);
    return {
      left: randomInRange(random, ACROSS_PERCENT),
      size,
      opacity: randomInRange(random, FLAKE_OPACITY),
      blur: Math.max(0, size - BLUR_FROM_SIZE) * BLUR_PER_PIXEL,
      fall,
      delay: -random() * fall,
      drift: randomInRange(random, DRIFT_DURATION),
    };
  });
}

/** The flakes, drawn once for the module, since they never change. */
const FLAKES = drawFlakes();

/**
 * Light snow falling over the hero photo, behind the hero's text and search.
 *
 * It covers the hero (`absolute inset-0`) and clips to it, ignores the pointer
 * and is hidden from assistive technology. Under reduced motion the stylesheet
 * hides every flake.
 */
export default function HeroSnow() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      {FLAKES.map((flake) => (
        <span
          key={`${flake.left},${flake.delay}`}
          className="lmaa-xmas-flake"
          style={{
            left: `${flake.left}%`,
            width: `${flake.size}px`,
            height: `${flake.size}px`,
            opacity: flake.opacity,
            filter: flake.blur > 0 ? `blur(${flake.blur.toFixed(2)}px)` : undefined,
            animationDuration: `${flake.fall.toFixed(2)}s, ${flake.drift.toFixed(2)}s`,
            animationDelay: `${flake.delay.toFixed(2)}s, 0s`,
          }}
        />
      ))}
    </div>
  );
}
