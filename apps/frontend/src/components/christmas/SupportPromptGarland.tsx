import "@/styles/christmas.css";
import { useId, useMemo } from "react";

import {
  Berries,
  GarlandGreens,
  GarlandLights,
  GoldStar,
  Gradients,
  SatinBow,
} from "./ChristmasOrnaments";
import { buildGarland } from "./garland-geometry";
import { svgSafeId } from "./svg-id";
import { useSettledBox } from "./useSettledBox";

/** Seed of the prompt garland's needles, apart from the search garland's so the two do not look copied. */
const GARLAND_SEED = 19;

/** Height of the bow's knot, in pixels above the card. */
const BOW_Y = -8;

/** Radius of the stars tucked into the garland, in pixels. */
const STAR_RADIUS = 5.5;

/** How far a trimming on the top or bottom edge sits outside the card, in pixels. */
const EDGE_TRIM_OFFSET = 6;

/** How far a trimming on a side sits outside the card, in pixels. */
const SIDE_TRIM_OFFSET = 4;

/**
 * Where the berries and stars sit around the card, as shares of its width and
 * height, alternating berries and stars so neither clusters.
 *
 * @property across - Horizontal position from `0` (left edge) to `1` (right edge).
 * @property down - Vertical position from `0` (top edge) to `1` (bottom edge).
 * @property outward - Horizontal and vertical push outside the card, in pixels.
 * @property kind - `berries` or `star`.
 */
const TRIMMINGS = [
  { across: 1 / 3, down: 0, outward: [0, -EDGE_TRIM_OFFSET], kind: "berries" },
  { across: 2 / 3, down: 0, outward: [0, -EDGE_TRIM_OFFSET], kind: "star" },
  { across: 0, down: 1 / 2, outward: [-SIDE_TRIM_OFFSET, 0], kind: "berries" },
  { across: 1, down: 1 / 2, outward: [SIDE_TRIM_OFFSET, 0], kind: "star" },
  { across: 1 / 4, down: 1, outward: [0, EDGE_TRIM_OFFSET], kind: "berries" },
  { across: 3 / 4, down: 1, outward: [0, EDGE_TRIM_OFFSET], kind: "star" },
] as const;

/** Inline style of the layer, stated here because the accent wash puts every direct child of the card on `position: relative`. */
const LAYER_STYLE = { position: "absolute", inset: 0, zIndex: 1 } as const;

/**
 * A fir garland with blinking fairy lights around the support prompt card,
 * with a satin bow on top and berries and gold stars tucked in.
 *
 * It is one SVG layer over the card (`inset: 0`) that draws beyond it, ignores
 * the pointer and is hidden from assistive technology, so the card's text,
 * its close control and its invitation stay fully usable. Unlike the hero, the
 * card stands on the page, so the bulbs follow the theme: they glow in Salon
 * and show a golden rim and glints on Papier.
 */
export default function SupportPromptGarland() {
  const id = svgSafeId(useId());
  const { ref, box } = useSettledBox();
  const garland = useMemo(() => (box ? buildGarland(box, GARLAND_SEED) : null), [box]);

  return (
    <svg
      ref={ref}
      aria-hidden="true"
      className="pointer-events-none h-full w-full overflow-visible"
      style={LAYER_STYLE}
    >
      <Gradients id={id} />
      {box && garland && (
        <>
          <GarlandGreens garland={garland} />
          <GarlandLights garland={garland} id={id} />
          {TRIMMINGS.map(({ across, down, outward: [outX, outY], kind }, index) => {
            const x = box.width * across + outX;
            const y = box.height * down + outY;
            return kind === "star" ? (
              <GoldStar key={kind + across + down} x={x} y={y} radius={STAR_RADIUS} id={id} />
            ) : (
              <Berries key={kind + across + down} x={x} y={y} turn={index} id={id} />
            );
          })}
          <SatinBow x={box.width / 2} y={BOW_Y} id={id} />
        </>
      )}
    </svg>
  );
}
