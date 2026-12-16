import { createHash } from "node:crypto";

import { sql } from "drizzle-orm";
import { Hono } from "hono";

import { db } from "../db/client.js";
import { CACHE_NONE, CACHE_REVALIDATE } from "../lib/cache-control.js";
import { HttpError } from "../lib/http.js";
import { logger } from "../lib/logger.js";
import { detectImageType } from "../lib/validate.js";

export const shopLogoRoutes = new Hono<{ Variables: { requestId: string } }>();

shopLogoRoutes.onError((error, c) => {
  const missing = error instanceof HttpError && error.status === 404;
  const status = missing ? 404 : 500;
  const errorId = crypto.randomUUID();
  const code = missing ? "LOGO_NOT_FOUND" : "LOGO_UNAVAILABLE";
  const message = missing ? "Logo nicht gefunden." : "Logo derzeit nicht verfügbar.";
  const details = {
    requestId: c.get("requestId"),
    operation: "shop.logo",
    errorId,
    status,
    code,
    outcome: missing ? "not_found" : "failed",
    cause: missing ? code : "Logo read failed",
  };
  if (missing) logger.info(details, message);
  else logger.error(details, message);
  c.header("Cache-Control", CACHE_NONE);
  return c.json({ error: { code, message, errorId } }, status);
});

shopLogoRoutes.get("/:id/:file", async (c) => {
  const { id, file } = c.req.param();
  if (!/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647 || !/^[a-f0-9]{64}\.webp$/.test(file))
    throw new HttpError(404, "Logo nicht gefunden.");

  const [row] = await db.execute<{ logo: string }>(sql`
    SELECT p.logo FROM operator_profiles p JOIN shops s ON s.id = p.shop_id
    WHERE s.id = ${Number(id)} AND s.visibility = 'public' AND s.is_active AND p.logo IS NOT NULL
  `);
  if (!row || createHash("sha256").update(row.logo).digest("hex") + ".webp" !== file)
    throw new HttpError(404, "Logo nicht gefunden.");

  const prefix = "data:image/webp;base64,";
  const image = Buffer.from(row.logo.slice(prefix.length), "base64");
  if (!row.logo.startsWith(prefix) || detectImageType(image) !== "webp") throw Error();

  // A shop may go private even if its image hasn't changed. Always recheck visibility.
  c.header("Cache-Control", CACHE_REVALIDATE);
  c.header("Content-Type", "image/webp");
  c.header("X-Content-Type-Options", "nosniff");
  return c.body(image);
});
