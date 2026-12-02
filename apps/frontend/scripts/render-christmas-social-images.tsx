/**
 * Renders the Christmas social preview images, one for each number of lit
 * Advent candles, which the layout links from the first Advent Sunday through
 * 6 January:
 *
 *   npm run render:christmas-social -w @lmaa/frontend
 *
 * Each image is a banner like the default social image, built by
 * `scripts/lib/brand-banner.mjs` on a Christmas market photograph
 * (`brand/christmas-market.jpg`), with the hero search's decoration around it:
 * a fir garland at the same distance from every edge with its lights and stars,
 * the Advent candles standing on its bottom edge inside it with the bow between
 * them, and falling snow. The decoration is drawn by the same components as on the landing page
 * and photographed by Chrome without animation, so the images match the page.
 *
 * The output is committed. Run it again after the photograph, the marks or the
 * decoration change.
 */

import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";

import { bannerSvg, readDrawing, SOCIAL_IMAGE } from "../../../scripts/lib/brand-banner.mjs";
import { buildAdventCandles } from "../src/components/christmas/advent-candle-geometry";
import { CandleBody, CandleLight } from "../src/components/christmas/AdventCandles";
import {
  GarlandGreens,
  GarlandLights,
  Gradients,
  SatinBow,
} from "../src/components/christmas/ChristmasOrnaments";
import { buildGarland, GARLAND_REACH } from "../src/components/christmas/garland-geometry";
import type { RoundedBox } from "../src/components/christmas/rounded-rect-contour";
import {
  CandleFlames,
  GarlandStars,
  SEARCH_GARLAND_SEED,
} from "../src/components/christmas/SearchTrimmings";
import { seededRandom } from "../src/components/christmas/seeded-random";
import { flakeCount, spawnFlake } from "../src/components/christmas/snowfall";
import { ADVENT_CANDLE_COUNT } from "../src/lib/christmas-season";
import { christmasSocialImagePath } from "../src/lib/christmas-social-image";

/** The frontend app's folder, which every path below is relative to. */
const APP = new URL("../", import.meta.url);

/** The photograph under the banner: a Christmas market at night, one of the home page's photographs. */
const PHOTO = new URL("../../brand/christmas-market.jpg", APP);

/** The decoration's stylesheet, inlined so the photographed page needs no file beside it. */
const STYLESHEET = new URL("src/styles/christmas.css", APP);

/** Folder the images are written to, with the names `christmasSocialImagePath` gives. */
const PUBLIC = new URL("public", APP);

/** Chrome, which photographs the page exactly as the site draws it. */
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/** Size of a social preview image, the one Open Graph and X recommend. */
const IMAGE = { width: SOCIAL_IMAGE.width, height: SOCIAL_IMAGE.height } as const;

/**
 * How much larger the decoration is drawn than on the landing page. A preview
 * is mostly shown at about 500px wide, where the page's sizes would turn the
 * garland into a thin line.
 */
const DECORATION_SCALE = 1.3;

/** Room between the garland's outermost needles and the image's edge, the same on every side, in image pixels. */
const EDGE_GAP = 16;

/** Distance of the garland's middle line from every edge of the image, in image pixels. */
const FRAME_INSET = GARLAND_REACH * DECORATION_SCALE + EDGE_GAP;

/** Corner radius of the garland's middle line, in image pixels. */
const FRAME_RADIUS = 24;

/** Height of the bow's knot from the garland's middle line, in the decoration's pixels; `0` sits it in the middle of the garland. */
const BOW_ON_GARLAND_Y = 0;

/** Width of the wordmark, narrower than on the default social image so the block fits inside the garland. */
const WORDMARK_WIDTH = 440;

/**
 * Height the wordmark and claim center on, in image pixels: halfway between
 * the garland's inner edge at the top (110px) and the tips of the candle
 * flames, which reach 116px above the garland's bottom line at 567px.
 */
const MARKS_MIDDLE = 280;

/** How much larger a flake is drawn than over the hero, for the same reason as {@link DECORATION_SCALE}. */
const FLAKE_SCALE = 1.5;

/** Seed of the snowflakes, so every run draws the same snow. */
const SNOW_SEED = 17;

/** Blur per pixel of radius of a soft flake, in pixels. */
const SOFT_FLAKE_BLUR = 0.5;

/** JPEG quality of the written images, from `1` to `100`; as in `render-brand-images.mjs`. */
const JPEG_QUALITY = 90;

/** Prefix of the gradient ids in the image. */
const GRADIENT_ID = "lmaa-xmas-social";

/**
 * Stops every animation, so each part is photographed in its resting state:
 * the lights lit, the flames upright and the stars hanging straight.
 */
const STILL_STYLE = "*, *::before, *::after { animation: none !important; }";

/**
 * Falling snow across the whole image, drawn as it falls over the hero.
 *
 * @returns The flakes as SVG circles.
 */
function Snow() {
  const random = seededRandom(SNOW_SEED);
  return (
    <g>
      {Array.from({ length: flakeCount(IMAGE.width) }, (_, index) => {
        const flake = spawnFlake(random, IMAGE.width, random() * IMAGE.height);
        return (
          <circle
            key={index}
            cx={flake.x}
            cy={flake.y}
            r={flake.radius * FLAKE_SCALE}
            fill="#fff"
            opacity={flake.opacity}
            style={
              flake.soft
                ? { filter: `blur(${flake.radius * FLAKE_SCALE * SOFT_FLAKE_BLUR}px)` }
                : undefined
            }
          />
        );
      })}
    </g>
  );
}

/**
 * One whole image as an SVG: the banner, the snow, and the garland with the
 * candles and the bow on its bottom edge.
 *
 * @param props.banner - The banner as a `data:` address.
 * @param props.litCandles - Number of lit candles, `1` to `4`.
 */
function ChristmasSocialImage({ banner, litCandles }: { banner: string; litCandles: number }) {
  // The garland is built for the frame shrunk by the scale and drawn enlarged,
  // so its needles, lights and candles grow while it still fills the frame.
  const box: RoundedBox = {
    width: (IMAGE.width - 2 * FRAME_INSET) / DECORATION_SCALE,
    height: (IMAGE.height - 2 * FRAME_INSET) / DECORATION_SCALE,
    radius: FRAME_RADIUS / DECORATION_SCALE,
  };
  const garland = buildGarland(box, SEARCH_GARLAND_SEED);
  const candles = buildAdventCandles(box.width, litCandles);
  // The candles and the bow are placed for the top edge, so moving them down by
  // the box's height puts them on its bottom edge, the candles rising into the
  // frame and the bow between them.
  const onBottomEdge = `translate(0 ${box.height})`;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      className="lmaa-xmas-night"
      width={IMAGE.width}
      height={IMAGE.height}
    >
      <Gradients id={GRADIENT_ID} />
      <image href={banner} width={IMAGE.width} height={IMAGE.height} />
      <Snow />
      <g transform={`translate(${FRAME_INSET} ${FRAME_INSET}) scale(${DECORATION_SCALE})`}>
        <g transform={onBottomEdge}>
          {candles.map(
            (candle) =>
              candle.lit && <CandleLight key={candle.x} candle={candle} id={GRADIENT_ID} />,
          )}
          {candles.map((candle) => (
            <CandleBody key={candle.x} candle={candle} id={GRADIENT_ID} />
          ))}
        </g>
        <GarlandGreens garland={garland} />
        <GarlandLights garland={garland} id={GRADIENT_ID} />
        <GarlandStars box={box} candles={candles} id={GRADIENT_ID} />
        <g transform={onBottomEdge}>
          <CandleFlames candles={candles} id={GRADIENT_ID} />
          <SatinBow x={box.width / 2} y={BOW_ON_GARLAND_Y} id={GRADIENT_ID} />
        </g>
      </g>
    </svg>
  );
}

/**
 * Photographs a page with Chrome at the image's size.
 *
 * @param html - The page.
 * @param folder - A folder of its own to put the page and the photograph in.
 * @returns The photograph as PNG.
 */
async function photograph(html: string, folder: string): Promise<Buffer> {
  const page = join(folder, "image.html");
  const shot = join(folder, "image.png");
  await writeFile(page, html);
  await promisify(execFile)(CHROME, [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--force-device-scale-factor=1",
    `--window-size=${IMAGE.width},${IMAGE.height}`,
    `--screenshot=${shot}`,
    `file://${page}`,
  ]);
  return readFile(shot);
}

const photo = `data:image/jpeg;base64,${(await readFile(PHOTO)).toString("base64")}`;
const [wordmark, claim] = await Promise.all(
  ["lmaa-wordmark.svg", "lmaa-claim.svg"].map((name) => readDrawing(name)),
);
const bannerLayout = { ...SOCIAL_IMAGE, wordmarkWidth: WORDMARK_WIDTH, middle: MARKS_MIDDLE };
const bannerPng = await sharp(Buffer.from(bannerSvg(bannerLayout, 0, wordmark, claim, photo)))
  .png()
  .toBuffer();
const banner = `data:image/png;base64,${bannerPng.toString("base64")}`;
const stylesheet = await readFile(STYLESHEET, "utf8");
const folder = await mkdtemp(join(tmpdir(), "lmaa-christmas-social-"));
try {
  for (let litCandles = 1; litCandles <= ADVENT_CANDLE_COUNT; litCandles++) {
    const svg = renderToStaticMarkup(
      <ChristmasSocialImage banner={banner} litCandles={litCandles} />,
    );
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}${stylesheet}${STILL_STYLE}</style></head><body>${svg}</body></html>`;
    const file = `${PUBLIC.pathname}${christmasSocialImagePath(litCandles)}`;
    await sharp(await photograph(html, folder))
      .jpeg({ quality: JPEG_QUALITY, mozjpeg: true })
      .toFile(file);
    console.log(file);
  }
} finally {
  await rm(folder, { recursive: true, force: true });
}
