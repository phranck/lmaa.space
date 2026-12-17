/// <reference types="astro/client" />

import { strToU8, zipSync } from "fflate";

import { resolveLogoBackground, type ExportSnapshot } from "@lmaa/shared";
import tokens from "@lmaa/shared/styles/tokens.css?raw";

import phosphorLicense from "../../../../../../node_modules/@phosphor-icons/react/LICENSE?raw";
import historyStyles from "../../../../../../packages/shared/styles/history.css?raw";
import fontStyles from "../../../assets/fonts/fonts.css?raw";
import lightTheme from "../../../styles/paper.css?raw";
import metadataStyles from "./archive-metadata.css?raw";
import { archivePage } from "./archive-page";
import styles from "./archive.css?raw";
import license from "./barlow-OFL.txt?raw";
import cards from "./operator.css?raw";

// file:// pages cannot reliably load sibling web fonts across opaque origins.
// Inline them in the archived stylesheet, never in the JSON record.
const fonts = import.meta.glob<string>("../../../assets/fonts/barlow-*.woff2", {
  query: "?inline",
  import: "default",
  eager: true,
});
function stylesheet(color: string | null) {
  const background = resolveLogoBackground(
    color && /^#[a-f\d]{6}([a-f\d]{2})?$/i.test(color) ? color : null,
  );
  const faces = fontStyles.replaceAll(/url\("\.\/(barlow-[\w-]+\.woff2)"\)/g, (_, name) => {
    const data = fonts["../../../assets/fonts/" + name];
    if (!data) throw new Error("Missing archive font");
    return `url("${data}")`;
  });
  return [
    faces,
    tokens,
    lightTheme,
    cards,
    historyStyles,
    styles,
    metadataStyles,
    `:root{--logo-bg:${background}}`,
  ].join("\n");
}

export async function createShopArchive(snapshot: ExportSnapshot): Promise<Blob> {
  const files: Record<string, Uint8Array> = {
    "shopdaten.json": strToU8(JSON.stringify(snapshot, null, 2)),
    "assets/archive.css": strToU8(stylesheet(snapshot.shop.logoBackgroundColor)),
    "assets/icons.txt": strToU8(
      phosphorLicense +
        "\nFacebook and Twitter icons from Font Awesome 6 by Fonticons, Inc. (https://fontawesome.com/), CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/), rendered via react-icons. Simple Icons (https://simpleicons.org/), CC0 1.0.",
    ),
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
