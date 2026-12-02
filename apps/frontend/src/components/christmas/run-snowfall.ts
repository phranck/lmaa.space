import { createSnowBank, depositSnow, resizeSnowBank, settleSnowBank } from "./snow-bank";
import { createSnowDrift, SNOW_HANG_HEIGHT, snowColumnAt } from "./snow-bank-shape";
import { createFlakeSprites, createSnowBankLayer, drawFlake } from "./snow-painter";
import {
  type Flake,
  FLAKE_REST_SECONDS,
  flakeCount,
  flakeSnow,
  flakeSnowReach,
  flakeX,
  type LyingFlake,
  spawnFlake,
} from "./snowfall";

/** Highest device pixel ratio the canvas is drawn at; sharper adds cost and no visible detail for soft snow. */
const MAX_PIXEL_RATIO = 2;

/** Longest stretch one frame advances the snow, in seconds, so a tab coming back from the background does not jump. */
const MAX_FRAME_SECONDS = 0.1;

/** Time between two paintings of the bank, in seconds; it grows too slowly for more to show. */
const BANK_PAINT_SECONDS = 0.1;

/** Milliseconds per second, to turn the frame clock into seconds. */
const MS_PER_SECOND = 1000;

/**
 * Lets snow fall on a canvas that covers the hero, and pile up along its
 * bottom edge. A flake that reaches the bank's surface stays lying there and
 * merges into it over {@link FLAKE_REST_SECONDS}, while a new flake starts
 * above the top edge, so the bank grows slowly for as long as the page is open
 * and starts bare on every visit.
 *
 * The canvas follows its own size, drawn sharp up to {@link MAX_PIXEL_RATIO},
 * and the snow stops while the hero is scrolled out of view.
 *
 * @param canvas - The snow canvas, sized by its stylesheet.
 * @returns A function that stops the snow and releases its observers.
 */
export function runSnowfall(canvas: HTMLCanvasElement): () => void {
  const context = canvas.getContext("2d");
  if (!context) return () => {};
  const random = Math.random;
  const sprites = createFlakeSprites();
  let width = 0;
  let height = 0;
  let bank = createSnowBank(0);
  const drift = createSnowDrift(random);
  const bankLayer = createSnowBankLayer();
  let nextBankPaint = 0;
  let flakes: Flake[] = [];
  let lying: LyingFlake[] = [];
  let frame = 0;
  let lastFrameAt = 0;
  let time = 0;

  const fit = () => {
    width = canvas.clientWidth;
    // The canvas reaches below the hero for the snow hanging over its edge.
    height = canvas.clientHeight - SNOW_HANG_HEIGHT;
    const scale = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(canvas.clientHeight * scale);
    context.setTransform(scale, 0, 0, scale, 0, 0);
    bank = resizeSnowBank(bank, width);
    bankLayer.fit(width, scale);
    nextBankPaint = 0;
    const count = flakeCount(width);
    flakes = flakes.slice(0, count);
    while (flakes.length < count) flakes.push(spawnFlake(random, width, random() * height));
  };

  /** Height of the snow's top at a position, where a flake comes to rest. */
  const snowTopAt = (x: number) => snowColumnAt(bank, drift, x).top;

  const tick = (now: number) => {
    const elapsed = lastFrameAt
      ? Math.min((now - lastFrameAt) / MS_PER_SECOND, MAX_FRAME_SECONDS)
      : 0;
    lastFrameAt = now;
    time += elapsed;
    context.clearRect(0, 0, width, height + SNOW_HANG_HEIGHT);
    if (time >= nextBankPaint) {
      bankLayer.paint((x) => snowColumnAt(bank, drift, x));
      nextBankPaint = time + BANK_PAINT_SECONDS;
    }
    bankLayer.draw(context, height);
    lying = lying.filter((resting) => {
      const merging = Math.min(elapsed, FLAKE_REST_SECONDS - resting.age);
      depositSnow(
        bank,
        resting.x,
        flakeSnowReach(resting.flake),
        (flakeSnow(resting.flake) * merging) / FLAKE_REST_SECONDS,
      );
      resting.age += merging;
      const left = 1 - resting.age / FLAKE_REST_SECONDS;
      if (left <= 0) return false;
      // It sinks into the bank as it merges, its center going from one radius
      // above the surface down to the surface.
      const surface = height - snowTopAt(resting.x);
      drawFlake(
        context,
        sprites,
        resting.flake,
        resting.x,
        surface - resting.flake.radius * left,
        left,
      );
      return true;
    });
    flakes.forEach((flake, index) => {
      flake.y += flake.speed * elapsed;
      const x = flakeX(flake, time);
      if (flake.y + flake.radius >= height - snowTopAt(x)) {
        lying.push({ flake, x, age: 0 });
        flakes[index] = spawnFlake(random, width, -flake.radius);
        return;
      }
      drawFlake(context, sprites, flake, x, flake.y, 1);
    });
    settleSnowBank(bank);
    frame = requestAnimationFrame(tick);
  };

  const start = () => {
    if (frame) return;
    lastFrameAt = 0;
    frame = requestAnimationFrame(tick);
  };

  const stop = () => {
    cancelAnimationFrame(frame);
    frame = 0;
  };

  fit();
  const resizeObserver = new ResizeObserver(fit);
  resizeObserver.observe(canvas);
  const visibilityObserver = new IntersectionObserver(([entry]) => {
    if (entry?.isIntersecting) start();
    else stop();
  });
  visibilityObserver.observe(canvas);

  return () => {
    stop();
    resizeObserver.disconnect();
    visibilityObserver.disconnect();
  };
}
