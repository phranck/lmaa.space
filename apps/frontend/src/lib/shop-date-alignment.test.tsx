import { readFileSync } from "node:fs";

import { CalendarBlankIcon, PencilSimpleIcon } from "@phosphor-icons/react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

// Compare painted pixels, since the text line box includes ascenders and descenders.
it.runIf(process.env.PUPPETEER_CORE && process.env.CHROME_BIN)(
  "centers both shop icons on the visible date digits",
  async () => {
    const { launch } = await import(/* @vite-ignore */ process.env.PUPPETEER_CORE!);
    const browser = await launch({
      executablePath: process.env.CHROME_BIN,
      headless: true,
      pipe: true,
      args: ["--disable-background-networking"],
    });
    try {
      const page = await browser.newPage();
      await page.setOfflineMode(true);
      const font = readFileSync(
        new URL("../assets/fonts/barlow-400-latin.woff2", import.meta.url),
      ).toString("base64");
      const source = readFileSync(
        new URL("../pages/shop/[identifier].astro", import.meta.url),
        "utf8",
      );
      const css = source.includes("shop-date.css")
        ? readFileSync(new URL("../styles/shop-date.css", import.meta.url), "utf8")
        : "";
      const wrapper = source.match(
        /<span\s+class="([^"]*)"\s+aria-hidden="true"\s*>\s*<DateIcon/,
      )![1];
      for (const [width, scale] of [
        [390, 2],
        [1280, 4],
      ]) {
        await page.setViewport({ width, height: 100, deviceScaleFactor: scale });
        for (const Icon of [CalendarBlankIcon, PencilSimpleIcon]) {
          const svg = renderToStaticMarkup(<Icon weight="duotone" />);
          await page.setContent(`<!doctype html><style>
            @font-face { font-family: Barlow; src: url(data:font/woff2;base64,${font}); }
            html { font-size: 18px; }
            body { color:black; background:white; margin: 0; padding-top: 8px; font-family: Barlow; }
            ${css}
          </style><div class="shop-date"><span class="${wrapper}">${svg}</span> <time>05.03.2025</time></div>`);
          await page.evaluate(() => document.fonts.ready);
          const png = await page.screenshot({
            clip: { x: 0, y: 0, width: 100, height: 36 },
            encoding: "base64",
          });
          const offset = await page.evaluate(async (data: string) => {
            const image = new Image();
            image.src = "data:image/png;base64," + data;
            await image.decode();
            const canvas = document.createElement("canvas");
            canvas.width = image.width;
            canvas.height = image.height;
            const ctx = canvas.getContext("2d")!;
            ctx.drawImage(image, 0, 0);
            const center = (left: number, width: number) => {
              const pixels = ctx.getImageData(left, 0, width, image.height).data;
              const rows = [];
              for (let i = 0; i < pixels.length; i += 4)
                if (pixels[i + 3] > 128 && pixels[i] < 180) rows.push(Math.floor(i / 4 / width));
              return (rows[0] + rows[rows.length - 1]) / 2 / devicePixelRatio;
            };
            const split = 17 * devicePixelRatio;
            return center(0, split) - center(split, image.width - split);
          }, png);
          expect.soft(Math.abs(offset)).toBeLessThanOrEqual(0.5);
        }
      }
    } finally {
      await browser.close();
    }
  },
);
