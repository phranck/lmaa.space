/// <reference types="astro/client" />

import { strToU8, zipSync } from "fflate";

import { resolveLogoBackground, type ExportSnapshot } from "@lmaa/shared";
import tokens from "@lmaa/shared/styles/tokens.css?raw";

import historyStyles from "../../../../../../packages/shared/styles/history.css?raw";
import { archivePage } from "./archive-page";
import styles from "./archive.css?raw";
import license from "./barlow-OFL.txt?raw";
import cards from "./operator.css?raw";

// file:// pages cannot reliably load sibling web fonts across opaque origins.
// Inline them in the archived stylesheet, never in the JSON record.
const fonts = import.meta.glob<string>(
  "../../../assets/fonts/{barlow-400-latin,barlow-600-latin,barlow-condensed-600}.woff2",
  { query: "?inline", import: "default", eager: true },
);
function stylesheet(color: string | null) {
  const background = resolveLogoBackground(
    color && /^#[a-f\d]{6}([a-f\d]{2})?$/i.test(color) ? color : null,
  );
  const faces = Object.entries(fonts).map(([name, url]) => {
    const family = name.includes("condensed") ? "Barlow Condensed" : "Barlow";
    return `@font-face{font-family:"${family}";font-weight:${name.includes("400") ? "400" : "600"};src:url("${url}") format("woff2")}`;
  });
  return [...faces, tokens, cards, historyStyles, styles, `:root{--logo-bg:${background}}`].join(
    "\n",
  );
}

export async function createShopArchive(snapshot: ExportSnapshot): Promise<Blob> {
  const files: Record<string, Uint8Array> = {
    "shopdaten.json": strToU8(JSON.stringify(snapshot, null, 2)),
    "assets/archive.css": strToU8(stylesheet(snapshot.shop.logoBackgroundColor)),
    "assets/barlow-OFL.txt": strToU8(license),
  };
  const match = /^data:image\/(webp|png|jpeg|gif|avif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(
    snapshot.shop.logo ?? "",
  );
  const logo = match ? `assets/logo.${match[1]}` : null;
  if (logo && match) files[logo] = Uint8Array.from(atob(match[2]), (char) => char.charCodeAt(0));
  files["index.html"] = strToU8(archivePage(snapshot, logo));
  return new Blob([new Uint8Array(zipSync(files))], { type: "application/zip" });
}
