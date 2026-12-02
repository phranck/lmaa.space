/**
 * The parts of an Advent candle as drawn: its body with wax drips and wick,
 * its flame, and the warm light it throws behind it. The hero search and the
 * Christmas social preview images draw their candles with these.
 */

import { type AdventCandle, CANDLE_BODY_OVERLAP, CANDLE_WIDTH } from "./advent-candle-geometry";

/** Radius of the warm light a flame throws onto what stands behind it, in pixels. */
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

/**
 * The warm light a burning candle throws behind it. It belongs under whatever
 * the candle stands on, so the light falls onto it from behind.
 *
 * @param props.candle - A lit candle.
 * @param props.id - The layer's gradient prefix.
 */
export function CandleLight({ candle, id }: { candle: AdventCandle; id: string }) {
  return (
    <circle
      className="lmaa-xmas-glow"
      cx={candle.x}
      cy={candle.top - CANDLELIGHT_LIFT}
      r={CANDLELIGHT_RADIUS}
      fill={`url(#${id}-candlelight)`}
      style={{ animationDelay: `${candle.flameDelay.toFixed(2)}s` }}
    />
  );
}

/**
 * A candle's body, wax drips, top face and wick. The flame is drawn apart, so
 * its flicker does not repaint the garland it stands beside.
 *
 * @param props.candle - The candle to draw.
 * @param props.id - The layer's gradient prefix.
 */
export function CandleBody({ candle, id }: { candle: AdventCandle; id: string }) {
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
export function CandleFlame({ candle, id }: { candle: AdventCandle; id: string }) {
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
