/**
 * The small pieces every Christmas decoration on the site draws with: the
 * shared gradients, gold stars, the satin bow, a hanging star, berries and a
 * fairy-light bulb. Each takes the gradient prefix of the SVG layer it sits
 * in, because a gradient is found by id within the page.
 */

import {
  BOW_SCALE,
  type FairyBulb,
  type GarlandGeometry,
  glintPath,
  starPoints,
} from "./garland-geometry";

/** Path data of the bow's left tail, mirrored for the right one, with the origin at the knot. */
const BOW_TAIL_PATH = "M-2 3 C-9 10 -20 14 -36 16 L-31 20 L-38 25 C-22 23 -9 16 2 5 Z";

/** Path data of the bow's left loop, mirrored for the right one. */
const BOW_LOOP_PATH = "M0 0 C-5 -16 -30 -23 -33 -9 C-35 2 -21 7 0 0 Z";

/** Path data of the shadow inside the bow's left loop. */
const BOW_LOOP_SHADE_PATH = "M0 0 C-8 -7 -20 -11 -25 -7 C-19 -5 -9 -2 0 0 Z";

/** Path data of the satin sheen along the bow's left loop, drawn as a stroke. */
const BOW_LOOP_SHINE_PATH = "M-4 -5 C-10 -14 -24 -18 -29 -11";

/** Share of a hanging star's radius between the thread's end and the star's center. */
const HANGING_STAR_DROP = 0.8;

/** Radius of a bulb's glow, in pixels. */
const BULB_GLOW_RADIUS = 11;

/** Horizontal radius of a bulb, in pixels. */
const BULB_RADIUS_X = 2.3;

/** Vertical radius of a bulb, in pixels. */
const BULB_RADIUS_Y = 3.3;

/** Arm length of a bulb's glint in the light theme, in pixels. */
const BULB_GLINT_SIZE = 7;

/** Number of berries in a cluster. */
const BERRY_COUNT = 3;

/** Radius of one berry, in pixels. */
const BERRY_RADIUS = 2.7;

/** Distance of each berry from the cluster's center, in pixels. */
const BERRY_SPREAD = 3.2;

/** Angle between two berries of a cluster, in radians: a little over a third of a turn, so they do not look placed. */
const BERRY_ANGLE_STEP = 2.1;

/**
 * Defines the shared gradients of one decoration layer.
 *
 * @param props.id - Prefix that keeps the ids unique on the page.
 */
export function Gradients({ id }: { id: string }) {
  return (
    <defs>
      <linearGradient id={`${id}-ribbon`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f0485e" />
        <stop offset="0.45" stopColor="#c0152f" />
        <stop offset="1" stopColor="#6e0a1a" />
      </linearGradient>
      <linearGradient id={`${id}-gold`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#fff4b0" />
        <stop offset="0.4" stopColor="#f5c242" />
        <stop offset="1" stopColor="#a86a0c" />
      </linearGradient>
      <radialGradient id={`${id}-warm`}>
        <stop offset="0" stopColor="#ffd98a" stopOpacity="0.9" />
        <stop offset="0.35" stopColor="#ffb347" stopOpacity="0.45" />
        <stop offset="1" stopColor="#ff9a2e" stopOpacity="0" />
      </radialGradient>
      <radialGradient id={`${id}-candlelight`}>
        <stop offset="0" stopColor="#ffcf7a" stopOpacity="0.55" />
        <stop offset="0.5" stopColor="#ff9f3a" stopOpacity="0.16" />
        <stop offset="1" stopColor="#ff8a1e" stopOpacity="0" />
      </radialGradient>
      <radialGradient id={`${id}-flame`} cx="0.5" cy="0.75" r="0.7">
        <stop offset="0" stopColor="#fffbe6" />
        <stop offset="0.35" stopColor="#ffe27a" />
        <stop offset="0.75" stopColor="#ff9b2a" />
        <stop offset="1" stopColor="#ff5a10" stopOpacity="0" />
      </radialGradient>
      <linearGradient id={`${id}-candleshade`} x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#fff" stopOpacity="0.55" />
        <stop offset="0.25" stopColor="#fff" stopOpacity="0.15" />
        <stop offset="0.7" stopColor="#000" stopOpacity="0" />
        <stop offset="1" stopColor="#000" stopOpacity="0.35" />
      </linearGradient>
      <radialGradient id={`${id}-berry`} cx="0.35" cy="0.3" r="0.8">
        <stop offset="0" stopColor="#ff8a8a" />
        <stop offset="0.35" stopColor="#c0152f" />
        <stop offset="1" stopColor="#4a0610" />
      </radialGradient>
    </defs>
  );
}

/**
 * A five-pointed gold star.
 *
 * @param props.x - Horizontal center.
 * @param props.y - Vertical center.
 * @param props.radius - Radius of the outer points.
 * @param props.id - The layer's gradient prefix.
 */
export function GoldStar({
  x,
  y,
  radius,
  id,
}: {
  x: number;
  y: number;
  radius: number;
  id: string;
}) {
  return (
    <polygon
      className="lmaa-xmas-star"
      points={starPoints(x, y, radius)}
      fill={`url(#${id}-gold)`}
      stroke="#8a560a"
      strokeWidth={0.6}
      strokeLinejoin="round"
    />
  );
}

/**
 * The red satin bow: two loops, two tails and a knot, drawn at {@link BOW_SCALE}.
 *
 * @param props.x - Horizontal position of the knot.
 * @param props.y - Vertical position of the knot.
 * @param props.id - The layer's gradient prefix.
 */
export function SatinBow({ x, y, id }: { x: number; y: number; id: string }) {
  const ribbon = `url(#${id}-ribbon)`;
  return (
    <g className="lmaa-xmas-bow" transform={`translate(${x} ${y}) scale(${BOW_SCALE})`}>
      {[1, -1].map((mirror) => (
        <g key={mirror} transform={`scale(${mirror} 1)`}>
          <path d={BOW_TAIL_PATH} fill={ribbon} />
          <path d={BOW_LOOP_PATH} fill={ribbon} />
          <path d={BOW_LOOP_SHADE_PATH} fill="rgba(60,0,10,.45)" />
          <path
            d={BOW_LOOP_SHINE_PATH}
            stroke="rgba(255,255,255,.35)"
            strokeWidth={1.4}
            fill="none"
            strokeLinecap="round"
          />
        </g>
      ))}
      <ellipse cx={0} cy={1} rx={6.5} ry={6} fill={ribbon} />
      <ellipse cx={-1.5} cy={-1} rx={2.5} ry={1.6} fill="rgba(255,255,255,.35)" />
    </g>
  );
}

/**
 * A gold star on a thread, swinging around its hook.
 *
 * @param props.x - Horizontal position of the hook.
 * @param props.y - Vertical position of the hook.
 * @param props.thread - Thread length in pixels.
 * @param props.radius - Star radius in pixels.
 * @param props.delay - Offset of the swing in seconds; negative values start it mid-swing.
 * @param props.id - The layer's gradient prefix.
 */
export function HangingStar({
  x,
  y,
  thread,
  radius,
  delay,
  id,
}: {
  x: number;
  y: number;
  thread: number;
  radius: number;
  delay: number;
  id: string;
}) {
  return (
    <g
      className="lmaa-xmas-swing"
      style={{ transformOrigin: `${x}px ${y}px`, animationDelay: `${delay}s` }}
    >
      <line x1={x} y1={y} x2={x} y2={y + thread} stroke="#d9b45a" strokeWidth={0.8} opacity={0.8} />
      <GoldStar x={x} y={y + thread + radius * HANGING_STAR_DROP} radius={radius} id={id} />
    </g>
  );
}

/**
 * A cluster of three red berries tucked into the garland.
 *
 * @param props.x - Horizontal center of the cluster.
 * @param props.y - Vertical center of the cluster.
 * @param props.turn - Rotation of the cluster in radians, so neighboring clusters differ.
 * @param props.id - The layer's gradient prefix.
 */
export function Berries({ x, y, turn, id }: { x: number; y: number; turn: number; id: string }) {
  return (
    <g className="lmaa-xmas-bow">
      {Array.from({ length: BERRY_COUNT }, (_, berry) => {
        const angle = turn + berry * BERRY_ANGLE_STEP;
        const berryX = x + Math.cos(angle) * BERRY_SPREAD;
        const berryY = y + Math.sin(angle) * BERRY_SPREAD;
        return (
          <g key={berry}>
            <circle cx={berryX} cy={berryY} r={BERRY_RADIUS} fill={`url(#${id}-berry)`} />
            <circle cx={berryX - 0.9} cy={berryY - 0.9} r={0.8} fill="#fff" opacity={0.7} />
          </g>
        );
      })}
    </g>
  );
}

/**
 * One fairy-light bulb: a warm glow for the dark, an opaque halo and golden
 * rim for paper, and a glint that flashes on paper. The stylesheet blends
 * between the two with `--lmaa-xmas-dayness`.
 *
 * @param props.bulb - The bulb to draw.
 * @param props.id - The layer's gradient prefix.
 */
function Bulb({ bulb, id }: { bulb: FairyBulb; id: string }) {
  return (
    <>
      <g
        className="lmaa-xmas-bulb"
        style={{
          animationDelay: `${bulb.delay.toFixed(2)}s`,
          animationDuration: `${bulb.duration.toFixed(2)}s`,
        }}
      >
        <circle
          className="lmaa-xmas-glow lmaa-xmas-glow-night"
          cx={bulb.x}
          cy={bulb.y}
          r={BULB_GLOW_RADIUS}
          fill={`url(#${id}-warm)`}
        />
        <circle
          className="lmaa-xmas-glow lmaa-xmas-glow-day"
          cx={bulb.x}
          cy={bulb.y}
          r={BULB_GLOW_RADIUS}
          fill={`url(#${id}-warm)`}
        />
        <ellipse
          className="lmaa-xmas-bulb-glass"
          cx={bulb.x}
          cy={bulb.y}
          rx={BULB_RADIUS_X}
          ry={BULB_RADIUS_Y}
          transform={`rotate(${bulb.rotation.toFixed(1)} ${bulb.x.toFixed(1)} ${bulb.y.toFixed(1)})`}
        />
      </g>
      <path
        className="lmaa-xmas-flare"
        d={glintPath(bulb.x, bulb.y, BULB_GLINT_SIZE)}
        fill="#fff"
        style={{ animationDelay: `${bulb.flareDelay.toFixed(2)}s` }}
      />
    </>
  );
}

/**
 * The garland's needles and stems, one path per color, under a shared shadow.
 * It belongs on a still layer, because it is thousands of strokes that should
 * be painted once.
 *
 * @param props.garland - The garland built for the measured box.
 */
export function GarlandGreens({ garland }: { garland: GarlandGeometry }) {
  return (
    <g className="lmaa-xmas-greens">
      {garland.strokes.map((stroke) => (
        <path
          key={stroke.color}
          d={stroke.path}
          stroke={stroke.color}
          strokeWidth={stroke.strokeWidth}
          strokeLinecap="round"
          fill="none"
        />
      ))}
    </g>
  );
}

/**
 * The fairy-light wire and its blinking bulbs. It belongs on a lively layer,
 * so the blinking does not repaint the garland.
 *
 * @param props.garland - The garland built for the measured box.
 * @param props.id - The layer's gradient prefix.
 */
export function GarlandLights({ garland, id }: { garland: GarlandGeometry; id: string }) {
  return (
    <>
      <polyline points={garland.wire} fill="none" stroke="#1a1a14" strokeWidth={1} opacity={0.8} />
      {garland.bulbs.map((bulb) => (
        <Bulb key={`${bulb.x},${bulb.y}`} bulb={bulb} id={id} />
      ))}
    </>
  );
}
