/**
 * The trimmings of the hero search's Advent garland: the candle flames, the
 * gold stars, the bow and the hanging stars. The hero draws all of them, and
 * the Christmas social preview images pick and place the ones they show.
 */

import type { AdventCandle } from "./advent-candle-geometry";
import { CandleFlame } from "./AdventCandles";
import { GoldStar, HangingStar, SatinBow } from "./ChristmasOrnaments";
import type { RoundedBox } from "./rounded-rect-contour";

/** Seed of the search garland's needles. */
export const SEARCH_GARLAND_SEED = 7;

/** Gold stars tucked into the garland on the box's sides: horizontal inset from the side, height and radius. */
const TUCKED_STARS = [
  { inset: 6, y: 20, radius: 5 },
  { inset: 6, y: 22, radius: 5 },
] as const;

/**
 * The two stars hanging from the box's bottom edge: inset from the side, thread
 * length, radius and swing offset in seconds. The longer one reaches 39px
 * under the box, which the room below the search in `christmas.css`
 * (`.lmaa-xmas-search-room`) counts on.
 */
const HANGING_STARS = [
  { inset: 26, thread: 18, radius: 9, delay: 0 },
  { inset: 26, thread: 24, radius: 8, delay: -1.3 },
] as const;

/** Distance of the top-edge stars outside the outer candles, in pixels. */
const TOP_STAR_GAP = 62;

/** Height of the top-edge stars, in pixels above the box. */
const TOP_STAR_Y = -10;

/** Radius of the top-edge stars, in pixels. */
const TOP_STAR_RADIUS = 5.5;

/** Height of the bow's knot, in pixels above the box. */
const BOW_Y = -9;

/**
 * The flames of the lit candles.
 *
 * @param props.candles - The candles built for the box.
 * @param props.id - The layer's gradient prefix.
 */
export function CandleFlames({ candles, id }: { candles: readonly AdventCandle[]; id: string }) {
  return candles.map(
    (candle) => candle.lit && <CandleFlame key={candle.x} candle={candle} id={id} />,
  );
}

/**
 * The gold stars on the garland: one on the top edge outside each outer
 * candle, and one tucked into each side.
 *
 * @param props.box - The box the garland runs around.
 * @param props.candles - The candles built for the box, which place the top stars.
 * @param props.id - The layer's gradient prefix.
 */
export function GarlandStars({
  box: { width, radius },
  candles,
  id,
}: {
  box: RoundedBox;
  candles: readonly AdventCandle[];
  id: string;
}) {
  const [leftTuckedStar, rightTuckedStar] = TUCKED_STARS;
  // A star sits on the straight part of the top edge, so on a narrow box it is
  // left out rather than floating beside a rounded corner.
  const topStars = [
    candles[0].x - TOP_STAR_GAP,
    candles[candles.length - 1].x + TOP_STAR_GAP,
  ].filter((x) => x >= radius && x <= width - radius);
  return (
    <>
      {topStars.map((x) => (
        <GoldStar key={x} x={x} y={TOP_STAR_Y} radius={TOP_STAR_RADIUS} id={id} />
      ))}
      <GoldStar
        x={leftTuckedStar.inset}
        y={leftTuckedStar.y}
        radius={leftTuckedStar.radius}
        id={id}
      />
      <GoldStar
        x={width - rightTuckedStar.inset}
        y={rightTuckedStar.y}
        radius={rightTuckedStar.radius}
        id={id}
      />
    </>
  );
}

/**
 * The satin bow in the middle of the garland's top edge.
 *
 * @param props.box - The box the garland runs around.
 * @param props.id - The layer's gradient prefix.
 */
export function GarlandBow({ box, id }: { box: RoundedBox; id: string }) {
  return <SatinBow x={box.width / 2} y={BOW_Y} id={id} />;
}

/**
 * The two stars swinging from the garland's bottom edge.
 *
 * @param props.box - The box the garland runs around.
 * @param props.id - The layer's gradient prefix.
 */
export function HangingStars({ box: { width, height }, id }: { box: RoundedBox; id: string }) {
  const [leftHangingStar, rightHangingStar] = HANGING_STARS;
  return (
    <>
      <HangingStar
        x={leftHangingStar.inset}
        y={height}
        thread={leftHangingStar.thread}
        radius={leftHangingStar.radius}
        delay={leftHangingStar.delay}
        id={id}
      />
      <HangingStar
        x={width - rightHangingStar.inset}
        y={height}
        thread={rightHangingStar.thread}
        radius={rightHangingStar.radius}
        delay={rightHangingStar.delay}
        id={id}
      />
    </>
  );
}
