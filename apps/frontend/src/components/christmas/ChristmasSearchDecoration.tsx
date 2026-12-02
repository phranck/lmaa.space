import "@/styles/christmas.css";
import { useId, useMemo } from "react";

import { buildAdventCandles } from "./advent-candle-geometry";
import { CandleBody, CandleLight } from "./AdventCandles";
import { GarlandGreens, GarlandLights, Gradients } from "./ChristmasOrnaments";
import { buildGarland } from "./garland-geometry";
import {
  CandleFlames,
  GarlandBow,
  GarlandStars,
  HangingStars,
  SEARCH_GARLAND_SEED,
} from "./SearchTrimmings";
import { svgSafeId } from "./svg-id";
import { useSettledBox } from "./useSettledBox";

/** Props of {@link ChristmasSearchDecoration}. */
interface ChristmasSearchDecorationProps {
  /** Number of lit Advent candles, `1` to `4`, as `adventCandlesNow` counts them. */
  litCandles: number;
}

/** Class of every decoration layer: over the box, out of the pointer's way, free to draw beyond it. */
const LAYER_CLASS =
  "lmaa-xmas-night pointer-events-none absolute inset-0 h-full w-full overflow-visible";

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
  const garland = useMemo(() => (box ? buildGarland(box, SEARCH_GARLAND_SEED) : null), [box]);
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
            candle.lit && <CandleLight key={candle.x} candle={candle} id={`${id}-back`} />,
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
          <>
            <CandleFlames candles={candles} id={`${id}-lively`} />
            <GarlandLights garland={garland} id={`${id}-lively`} />
            <GarlandStars box={box} candles={candles} id={`${id}-lively`} />
            <GarlandBow box={box} id={`${id}-lively`} />
            <HangingStars box={box} id={`${id}-lively`} />
          </>
        )}
      </svg>
    </>
  );
}
