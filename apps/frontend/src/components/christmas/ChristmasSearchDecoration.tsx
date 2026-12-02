import "@/styles/christmas.css";
import { type ReactNode, useId, useMemo } from "react";

import {
  type AdventCandle,
  buildAdventCandles,
  CANDLE_BODY_OVERLAP,
  CANDLE_WIDTH,
} from "./advent-candle-geometry";
import {
  GarlandGreens,
  GarlandLights,
  GoldStar,
  Gradients,
  HangingStar,
  SatinBow,
} from "./ChristmasOrnaments";
import { buildGarland } from "./garland-geometry";
import type { RoundedBox } from "./rounded-rect-contour";
import { svgSafeId } from "./svg-id";
import { useSettledBox } from "./useSettledBox";

/** Props of {@link ChristmasSearchDecoration}. */
interface ChristmasSearchDecorationProps {
  /** Number of lit Advent candles, `1` to `4`, as `adventCandlesNow` counts them. */
  litCandles: number;
}

/** Seed of the search garland's needles. */
const GARLAND_SEED = 7;

/** Radius of the warm light a flame throws onto the glass behind it, in pixels. */
const CANDLELIGHT_RADIUS = 70;

/** How far above the candle's top the center of its light sits, in pixels. */
const CANDLELIGHT_LIFT = 14;

/** Radius of the bright halo right around a flame, in pixels. */
const FLAME_HALO_RADIUS = 22;

/** How far above the candle's top the flame halo's center sits, in pixels. */
const FLAME_HALO_LIFT = 13;

/**
 * Path data of a candle flame, with the origin at the middle of the candle's
 * top. It reaches 25px up, which the room above the search in
 * `christmas.css` (`.lmaa-xmas-search-room`) counts on.
 */
const FLAME_PATH = "M0 -3 C-5.5 -7 -5 -14 0 -25 C5 -14 5.5 -7 0 -3 Z";

/** Corner radius of a candle body, in pixels. */
const CANDLE_CORNER_RADIUS = 2.5;

/** Vertical radius of the candle's top face, in pixels. */
const CANDLE_TOP_RADIUS = 2.2;

/** How much narrower the burned hollow in a lit candle's top is than the candle, in pixels per side. */
const CANDLE_HOLLOW_INSET = 2.2;

/** Length of a wick above the candle's top, in pixels. */
const WICK_LENGTH = 6;

/** Sideways lean of a wick, in pixels. */
const WICK_LEAN = 0.6;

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

/** Class of every decoration layer: over the box, out of the pointer's way, free to draw beyond it. */
const LAYER_CLASS =
  "lmaa-xmas-night pointer-events-none absolute inset-0 h-full w-full overflow-visible";

/**
 * A candle's body, wax drips, top face and wick. The flame is drawn on the
 * lively layer, so its flicker does not repaint the garland.
 *
 * @param props.candle - The candle to draw.
 * @param props.id - The layer's gradient prefix.
 */
function CandleBody({ candle, id }: { candle: AdventCandle; id: string }) {
  const left = candle.x - CANDLE_WIDTH / 2;
  const bodyHeight = candle.height + CANDLE_BODY_OVERLAP;
  return (
    <g className="lmaa-xmas-candle">
      <rect
        x={left}
        y={candle.top}
        width={CANDLE_WIDTH}
        height={bodyHeight}
        rx={CANDLE_CORNER_RADIUS}
        fill={candle.color}
      />
      <rect
        x={left}
        y={candle.top}
        width={CANDLE_WIDTH}
        height={bodyHeight}
        rx={CANDLE_CORNER_RADIUS}
        fill={`url(#${id}-candleshade)`}
      />
      {candle.drips.map((drip) => (
        <g key={drip.path}>
          <path d={drip.path} fill={candle.color} />
          <path
            d={drip.path}
            fill="rgba(255,255,255,.18)"
            stroke="rgba(0,0,0,.22)"
            strokeWidth={0.5}
          />
          <line
            x1={drip.highlightX}
            y1={drip.highlightTop}
            x2={drip.highlightX}
            y2={drip.highlightBottom}
            stroke="rgba(255,255,255,.55)"
            strokeWidth={0.6}
            strokeLinecap="round"
          />
        </g>
      ))}
      <ellipse
        cx={candle.x}
        cy={candle.top + 1}
        rx={CANDLE_WIDTH / 2}
        ry={CANDLE_TOP_RADIUS}
        fill={candle.color}
        stroke="rgba(255,255,255,.45)"
        strokeWidth={0.8}
      />
      {candle.lit && (
        <ellipse
          cx={candle.x}
          cy={candle.top + 1.2}
          rx={CANDLE_WIDTH / 2 - CANDLE_HOLLOW_INSET}
          ry={1.3}
          fill="rgba(0,0,0,.2)"
        />
      )}
      <line
        x1={candle.x}
        y1={candle.top}
        x2={candle.x + WICK_LEAN}
        y2={candle.top - WICK_LENGTH}
        stroke={candle.lit ? "#2a1a10" : "#3a2a1e"}
        strokeWidth={1.3}
        strokeLinecap="round"
      />
    </g>
  );
}

/**
 * A burning candle's flame with its halo and blue core.
 *
 * @param props.candle - A lit candle.
 * @param props.id - The layer's gradient prefix.
 */
function CandleFlame({ candle, id }: { candle: AdventCandle; id: string }) {
  const timing = { animationDelay: `${candle.flameDelay.toFixed(2)}s` };
  return (
    <g>
      <circle
        className="lmaa-xmas-glow"
        cx={candle.x}
        cy={candle.top - FLAME_HALO_LIFT}
        r={FLAME_HALO_RADIUS}
        fill={`url(#${id}-warm)`}
        style={timing}
      />
      <g transform={`translate(${candle.x} ${candle.top})`}>
        <path
          className="lmaa-xmas-flame"
          d={FLAME_PATH}
          fill={`url(#${id}-flame)`}
          style={{ ...timing, animationDuration: `${candle.flameDuration.toFixed(2)}s` }}
        />
        <ellipse cx={0} cy={-6} rx={1.6} ry={2.6} fill="#7fb0ff" opacity={0.55} />
      </g>
    </g>
  );
}

/**
 * Everything on the lively layer: the flames, the fairy lights, the stars and
 * the bow, placed for the measured box.
 *
 * @param props.box - The measured search box.
 * @param props.candles - The candles built for that box.
 * @param props.id - The layer's gradient prefix.
 * @param props.children - The fairy lights, built by the caller from the same garland as the greens.
 */
function LivelyTrimmings({
  box: { width, height, radius },
  candles,
  id,
  children,
}: {
  box: RoundedBox;
  candles: readonly AdventCandle[];
  id: string;
  children: ReactNode;
}) {
  const [leftTuckedStar, rightTuckedStar] = TUCKED_STARS;
  const [leftHangingStar, rightHangingStar] = HANGING_STARS;
  // A star sits on the straight part of the top edge, so on a narrow box it is
  // left out rather than floating beside a rounded corner.
  const topStars = [
    candles[0].x - TOP_STAR_GAP,
    candles[candles.length - 1].x + TOP_STAR_GAP,
  ].filter((x) => x >= radius && x <= width - radius);
  return (
    <>
      {candles.map(
        (candle) => candle.lit && <CandleFlame key={candle.x} candle={candle} id={id} />,
      )}
      {children}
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
      <SatinBow x={width / 2} y={BOW_Y} id={id} />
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

/**
 * The Christmas decoration of the hero search: a fir garland with fairy
 * lights, gold stars and a satin bow around the box, and four Advent candles
 * on its top edge of which `litCandles` burn.
 *
 * It renders three absolutely positioned SVG layers over the box and sits in
 * the box's positioned wrapper BEFORE the box itself:
 * - the candlelight layer has no z-index, so it paints under the box's glass
 *   and the light falls onto it from behind;
 * - the still layer holds the candles and the garland's thousands of needles,
 *   on a compositor layer of its own so it is painted once;
 * - the lively layer holds everything that moves (flames, bulbs, swinging
 *   stars) together with the bow and the stars.
 *
 * Every layer ignores the pointer and is hidden from assistive technology, so
 * the field and the button stay fully usable. The hero is always dark, so the
 * layers take the dark look whatever the theme. The garland is rebuilt only
 * when the box's size settles.
 */
export default function ChristmasSearchDecoration({ litCandles }: ChristmasSearchDecorationProps) {
  const id = svgSafeId(useId());
  const { ref, box } = useSettledBox();
  const garland = useMemo(() => (box ? buildGarland(box, GARLAND_SEED) : null), [box]);
  const candles = useMemo(
    () => (box ? buildAdventCandles(box.width, litCandles) : []),
    [box, litCandles],
  );

  return (
    <>
      <svg ref={ref} aria-hidden="true" className={LAYER_CLASS}>
        <Gradients id={`${id}-back`} />
        {candles.map(
          (candle) =>
            candle.lit && (
              <circle
                key={candle.x}
                className="lmaa-xmas-glow"
                cx={candle.x}
                cy={candle.top - CANDLELIGHT_LIFT}
                r={CANDLELIGHT_RADIUS}
                fill={`url(#${id}-back-candlelight)`}
                style={{ animationDelay: `${candle.flameDelay.toFixed(2)}s` }}
              />
            ),
        )}
      </svg>
      <svg aria-hidden="true" className={`${LAYER_CLASS} lmaa-xmas-still z-[1]`}>
        <Gradients id={`${id}-still`} />
        {candles.map((candle) => (
          <CandleBody key={candle.x} candle={candle} id={`${id}-still`} />
        ))}
        {garland && <GarlandGreens garland={garland} />}
      </svg>
      <svg aria-hidden="true" className={`${LAYER_CLASS} z-[1]`}>
        <Gradients id={`${id}-lively`} />
        {box && garland && (
          <LivelyTrimmings box={box} candles={candles} id={`${id}-lively`}>
            <GarlandLights garland={garland} id={`${id}-lively`} />
          </LivelyTrimmings>
        )}
      </svg>
    </>
  );
}
