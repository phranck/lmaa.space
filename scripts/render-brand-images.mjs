#!/usr/bin/env node

/**
 * Renders every image that shows the LMAA marks outside a page: the favicons
 * of the website and the dashboard, the default social image, the email
 * masthead, the README's hero, the GitHub preview, the Mastodon and Bluesky
 * banners and avatars, and the marks as PNGs for the media library of the
 * dashboard's social preview editor. All of them are drawn from the drawings
 * in `packages/ui/src/assets/marks`, so a change to a mark reaches every image
 * by running this once more:
 *
 *   node scripts/render-brand-images.mjs
 *
 * `favicons`, `banners` or `media` as the argument renders only that part; the
 * avatars belong to `media`.
 *
 * The output is committed. The email masthead keeps its name because stored
 * email settings link it by URL. What goes into `brand/` is uploaded by hand
 * to Mastodon, Bluesky, GitHub and the dashboard.
 */

import { readFile, writeFile } from "node:fs/promises";

import sharp from "sharp";

import {
  bannerSvg,
  GOLD,
  headFill,
  heightAt,
  INK,
  PAPER,
  place,
  readDrawing,
  ROW,
  SOCIAL_IMAGE,
  STACK,
} from "./lib/brand-banner.mjs";

const ROOT = new URL("../", import.meta.url);

const FAVICON_DIRECTORIES = ["apps/frontend/public", "apps/dashboard/public"];
const FAVICON_PNG_SIZE = 64;

/*
 * The banners stand in the shop window: Taylor Vick's photograph of a shop
 * front, cropped from its middle.
 */
const SHOP_WINDOW = new URL("brand/shop-window.jpg", ROOT);

const EMAIL_MASTHEAD = { width: 1200, height: 300, wordmarkWidth: 400, arrangement: STACK };
// GitHub's social preview, which it shows best at 1280 by 640.
const GITHUB_PREVIEW = { width: 1280, height: 640, wordmarkWidth: 589, arrangement: STACK };
// Mastodon scales every profile header to 1500 by 500, and X takes the same.
const PROFILE_HEADER = { width: 1500, height: 500, wordmarkWidth: 450, arrangement: ROW };
// Bluesky crops its banner to 3:1 and takes at most 2000 px on the long side.
const BLUESKY_BANNER = { width: 2000, height: 667, wordmarkWidth: 600, arrangement: ROW };

/*
 * Each banner and where it goes; the extension decides the format. A banner is
 * a photograph, so it is a JPEG wherever no transparency is needed: GitHub and
 * Bluesky take at most 1 MB. The README shows the social image with its
 * corners cut into the file, because GitHub strips the style a radius would
 * need, so that one is a PNG, with its colors reduced to a palette to keep it
 * small. The README shows it 860 px wide, so 33 px here are 24 px on screen.
 */
const BANNERS = [
  { file: "apps/frontend/public/og-image.jpg", layout: SOCIAL_IMAGE },
  { file: "apps/frontend/public/email-masthead.jpg", layout: EMAIL_MASTHEAD },
  { file: ".github/assets/hero.png", layout: SOCIAL_IMAGE, cornerRadius: 33 },
  { file: "brand/github-preview.jpg", layout: GITHUB_PREVIEW },
  { file: "brand/mastodon-header.jpg", layout: PROFILE_HEADER },
  { file: "brand/bluesky-banner.jpg", layout: BLUESKY_BANNER },
];

/*
 * The avatars: the icon in gold with the llama's head in ink, as the favicon
 * shows it, on a gold ground so a platform's rounding cuts gold. Mastodon
 * rounds an avatar's corners by 8 px, so the icon fills it. Bluesky shows it
 * round, so the icon shrinks to keep the ears inside the circle.
 */
const AVATARS = [
  { file: "brand/mastodon-avatar.png", size: 400, iconShare: 1 },
  { file: "brand/bluesky-avatar.png", size: 1000, iconShare: 0.82 },
];

/*
 * The marks as PNGs with a transparent ground, at the width given here. The
 * gold ones, and the claim in paper, are for the media library of the
 * dashboard's social preview editor, which takes no SVG, and match the
 * banners. The ink ones fill the squircle and the letters in ink and the
 * llama's head in gold, and the gold ones swap the two colors. Without a head
 * color, the head stays cut out.
 */
const MEDIA_IMAGES = [
  { file: "brand/lmaa-icon.png", drawing: "icon", width: 512, color: GOLD },
  { file: "brand/lmaa-wordmark.png", drawing: "wordmark", width: 1200, color: GOLD },
  { file: "brand/lmaa-claim.png", drawing: "claim", width: 1200, color: PAPER },
  { file: "brand/lmaa-icon-ink.png", drawing: "icon", width: 512, color: INK, head: GOLD },
  { file: "brand/lmaa-wordmark-ink.png", drawing: "wordmark", width: 1200, color: INK, head: GOLD },
  { file: "brand/lmaa-icon-gold.png", drawing: "icon", width: 512, color: GOLD, head: INK },
  {
    file: "brand/lmaa-wordmark-gold.png",
    drawing: "wordmark",
    width: 1200,
    color: GOLD,
    head: INK,
  },
];
const JPEG_QUALITY = 90;

/**
 * The favicon: the icon in gold with the llama's head in ink. A tab bar is
 * light or dark depending on the browser, so the head is filled rather than
 * left open, and the icon reads the same on either. The drawing carries the
 * head as a path of its own for this, the one the website's header fills as
 * well.
 *
 * @param {{viewBox: number[], content: string}} icon - The icon drawing.
 * @returns {string} A complete SVG document.
 */
function faviconSvg(icon) {
  const [, , size] = icon.viewBox;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${icon.viewBox.join(" ")}">`,
    `<style>${headFill(INK)}</style>`,
    place(icon, 0, 0, size, GOLD),
    "</svg>",
    "",
  ].join("\n");
}

/**
 * Writes the favicon as SVG and as PNG into every app that serves one.
 *
 * @param {{viewBox: number[], content: string}} icon - The icon drawing.
 */
async function renderFavicons(icon) {
  const svg = faviconSvg(icon);
  const png = await sharp(Buffer.from(svg), { density: 72 })
    .resize(FAVICON_PNG_SIZE, FAVICON_PNG_SIZE)
    .png()
    .toBuffer();
  for (const directory of FAVICON_DIRECTORIES) {
    await writeFile(new URL(`${directory}/favicon.svg`, ROOT), svg);
    await writeFile(new URL(`${directory}/favicon.png`, ROOT), png);
    console.log(`${directory}/favicon.svg and favicon.png`);
  }
}

/**
 * Writes every banner in `BANNERS`, each on the shop window.
 *
 * @param {{viewBox: number[], content: string}} wordmark - The wordmark drawing.
 * @param {{viewBox: number[], content: string}} claim - The claim drawing.
 */
async function renderBanners(wordmark, claim) {
  const photo = `data:image/jpeg;base64,${(await readFile(SHOP_WINDOW)).toString("base64")}`;
  for (const { file, layout, cornerRadius = 0 } of BANNERS) {
    const image = sharp(Buffer.from(bannerSvg(layout, cornerRadius, wordmark, claim, photo)));
    const encoded = file.endsWith(".png")
      ? image.png({ palette: true, compressionLevel: 9 })
      : image.jpeg({ quality: JPEG_QUALITY, mozjpeg: true });
    await encoded.toFile(new URL(file, ROOT).pathname);
    console.log(file);
  }
}

/**
 * Writes the avatars: the icon in gold with the head in ink, centered on a
 * gold square at the share of its size `AVATARS` gives.
 *
 * @param {{viewBox: number[], content: string}} icon - The icon drawing.
 */
async function renderAvatars(icon) {
  for (const { file, size, iconShare } of AVATARS) {
    const iconSize = size * iconShare;
    const svg = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">`,
      `<style>${headFill(INK)}</style>`,
      `<rect width="${size}" height="${size}" fill="${GOLD}"/>`,
      place(icon, (size - iconSize) / 2, (size - iconSize) / 2, iconSize, GOLD),
      "</svg>",
    ].join("\n");
    await sharp(Buffer.from(svg)).png().toFile(new URL(file, ROOT).pathname);
    console.log(file);
  }
}

/**
 * Writes the marks as PNGs with a transparent ground, in the colors
 * `MEDIA_IMAGES` gives each. The claim's last word is always gold.
 *
 * @param {Record<string, {viewBox: number[], content: string}>} drawings - The
 *   drawings by the names `MEDIA_IMAGES` uses.
 */
async function renderMediaImages(drawings) {
  for (const { file, drawing, width, color, head } of MEDIA_IMAGES) {
    const source = drawings[drawing];
    const height = Math.ceil(heightAt(source, width));
    const svg = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">`,
      `<style>#highlight { color: ${GOLD}; }${head ? ` ${headFill(head)}` : ""}</style>`,
      place(source, 0, 0, width, color),
      "</svg>",
    ].join("\n");
    await sharp(Buffer.from(svg)).png().toFile(new URL(file, ROOT).pathname);
    console.log(file);
  }
}

const [icon, wordmark, claim] = await Promise.all(
  ["lmaa-icon.svg", "lmaa-wordmark.svg", "lmaa-claim.svg"].map(readDrawing),
);
const only = process.argv[2];
if (only !== undefined && !["favicons", "banners", "media"].includes(only)) {
  throw new Error(`unknown argument ${only}: give favicons, banners, media, or nothing for all`);
}
if (only === undefined || only === "favicons") await renderFavicons(icon);
if (only === undefined || only === "banners") await renderBanners(wordmark, claim);
if (only === undefined || only === "media") {
  await renderMediaImages({ icon, wordmark, claim });
  await renderAvatars(icon);
}
