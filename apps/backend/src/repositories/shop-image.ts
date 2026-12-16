import { sql } from "drizzle-orm";

import { env } from "../config/env.js";

export const shopLogoPath = "/api/v1/shop-logos";

/** Keep image bytes out of lists and social metadata. Private editors use their authenticated profile. */
export function shopImage(alias: "s" | "shops") {
  const shop = sql.identifier(alias);
  const base = new URL(shopLogoPath + "/", env.FRONTEND_URL).href;
  return sql<string | null>`COALESCE(
    (SELECT ${base}::text || shop_id || '/' || encode(sha256(convert_to(logo, 'UTF8')), 'hex') || '.webp'
     FROM operator_profiles
     WHERE shop_id = ${shop}.id AND logo IS NOT NULL
       AND ${shop}.visibility = 'public' AND ${shop}.is_active),
    ${shop}.og_image
  )`;
}
