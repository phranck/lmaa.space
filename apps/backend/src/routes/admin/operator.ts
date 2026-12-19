import { timingSafeEqual } from "node:crypto";

import { desc, eq } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { getCookie } from "hono/cookie";
import { z } from "zod";

import { env } from "../../config/env.js";
import { db } from "../../db/client.js";
import { editorialAccess, operatorHistory, operatorProfiles, shops } from "../../db/schema.js";
import { CACHE_NONE } from "../../lib/cache-control.js";
import { HttpError, ok } from "../../lib/http.js";
import { logger } from "../../lib/logger.js";
import { requireAdmin, type AuthVariables } from "../../middleware/auth.js";
import { revokeOperatorAccess } from "../../repositories/operator-revoke.js";
import { changesForAdmin } from "../../repositories/shop-history.js";
import { issueEditorTicket } from "../../services/editorial-access.js";
import { digest } from "../../services/operator-access.js";
import { compactLogo } from "../../services/operator-logo.js";
import { operatorMessage } from "../../services/operator-mail.js";
import {
  notificationPreview,
  notifyOperator,
  reconcileNotification,
} from "../../services/operator-notification.js";
import { operatorError, operatorId } from "../operator.js";

const missing = () => new HttpError(404, "Shop nicht gefunden.", "SHOP_NOT_FOUND");
export const adminOperatorRoutes = new Hono<{ Variables: AuthVariables & { requestId: string } }>();
adminOperatorRoutes.onError(operatorError);
const path = "/shops/:id/operator";
adminOperatorRoutes.use(
  path + "/*",
  async (c, next) => {
    c.header("Cache-Control", CACHE_NONE);
    await next();
  },
  requireAdmin,
);

adminOperatorRoutes.post(path + "/editor-ticket", async (c) => {
  if (
    c.req.header("origin") !== new URL(env.DASHBOARD_URL).origin ||
    !/^application\/json(?:;|$)/i.test(c.req.header("content-type") ?? "")
  ) {
    throw new HttpError(403, "Ungültige Anfrage.", "EDITORIAL_ORIGIN");
  }
  return ok(c, await issueEditorTicket(operatorId(c), getCookie(c, "session") ?? ""));
});

const notification = z.union([
  z
    .object({
      templateId: z.number().int().positive().max(2147483647),
      confirmation: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .strict(),
  z
    .object({
      action: z.literal("reconcile"),
      mailId: z.number().int().positive().max(2147483647).nullable(),
      at: z.string().datetime(),
      confirmed: z.enum(["accepted", "failed"]),
    })
    .strict(),
]);

adminOperatorRoutes.get(path + "/notify", async (c) =>
  ok(c, await notificationPreview(operatorId(c), c.get("adminId"))),
);
adminOperatorRoutes.post(path + "/notify", async (c) => {
  if (
    c.req.header("origin") !== new URL(env.DASHBOARD_URL).origin ||
    !/^application\/json(?:;|$)/i.test(c.req.header("content-type") ?? "")
  )
    throw new HttpError(403, "Ungültige Anfrage.", "NOTIFY_ORIGIN");
  const input = notification.safeParse(await c.req.json().catch(() => null));
  if (!input.success) throw new HttpError(400, "Ungültige Bestätigung.", "NOTIFY_CONFIRMATION");
  const id = operatorId(c);
  if ("action" in input.data) {
    if (!(await reconcileNotification(id, input.data)))
      throw new HttpError(
        409,
        "Versandstatus hat sich geändert. Bitte erneut prüfen.",
        "NOTIFY_STALE",
      );
    return ok(c, { state: "reconciled" });
  }
  const state = await notifyOperator(id, c.get("adminId"), input.data);
  if (state === "accepted") return ok(c, { state });
  const errorId = crypto.randomUUID();
  logger.error(
    {
      requestId: c.get("requestId"),
      shopId: id,
      errorId,
      operation: "operator.notify",
      status: 200,
      code: "OPERATOR_MAIL_FAILED",
      outcome: state,
      cause: "Provider acceptance unconfirmed",
    },
    "Operator notification incomplete",
  );
  return ok(c, { state, errorId });
});

adminOperatorRoutes.get(path + "/profile", async (c) => {
  const id = operatorId(c);
  const [profile] = await db
    .select({ logo: operatorProfiles.logo, originalImage: shops.ogImage })
    .from(shops)
    .leftJoin(operatorProfiles, eq(operatorProfiles.shopId, shops.id))
    .where(eq(shops.id, id));
  if (!profile) throw missing();
  return ok(c, profile);
});
adminOperatorRoutes.get(path + "/history", async (c) => {
  const rows = await db
    .select({
      id: operatorHistory.id,
      actor: operatorHistory.actor,
      createdAt: operatorHistory.createdAt,
      changes: operatorHistory.changes,
    })
    .from(operatorHistory)
    .where(eq(operatorHistory.shopId, operatorId(c)))
    .orderBy(desc(operatorHistory.createdAt), desc(operatorHistory.id));
  return ok(
    c,
    rows
      .map((row) => ({ ...row, changes: changesForAdmin(row.changes) }))
      .filter((row) => Object.keys(row.changes).length),
  );
});
adminOperatorRoutes.post(path + "/revoke", async (c) => {
  const id = operatorId(c);
  const shop = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(shops).where(eq(shops.id, id)).for("update");
    if (!current) throw missing();
    await tx.delete(editorialAccess).where(eq(editorialAccess.shopId, id));
    await revokeOperatorAccess(tx, id);
    return current;
  });
  const mail = await operatorMessage(shop, shop.contactEmail, "revoke").catch(
    () => "unknown" as const,
  );
  if (mail === "failed" || mail === "unknown") {
    const errorId = crypto.randomUUID();
    logger.error(
      {
        requestId: c.get("requestId"),
        operation: "operator.revoke",
        status: 200,
        code: "OPERATOR_MAIL_FAILED",
        errorId,
        outcome: "revoked",
        cause: mail,
      },
      "Revocation notification incomplete",
    );
    return ok(c, { mail, errorId });
  }
  return ok(c, { mail });
});
// A signed result can be saved byte-for-byte without fetching the URL again.
// Bump the purpose version when the validation or encoding policy changes.
function previewSignature(adminId: number, shopId: number, logo: string) {
  return digest(JSON.stringify(["admin-logo-v1", adminId, shopId, logo]));
}
async function readLogo(c: Context) {
  const body = await c.req.json<{ source?: unknown; signature?: unknown }>().catch(() => null);
  if (typeof body?.source !== "string" && body?.source !== null)
    throw new HttpError(400, "Logo fehlt.", "INVALID_LOGO");
  return { source: body.source, signature: body.signature };
}
adminOperatorRoutes.post(path + "/logo/preview", async (c) => {
  const shopId = operatorId(c);
  const { source } = await readLogo(c);
  const logo = await compactLogo(source);
  return ok(c, {
    logo,
    signature: logo ? previewSignature(c.get("adminId"), shopId, logo) : undefined,
  });
});
adminOperatorRoutes.put(path + "/logo", async (c) => {
  const shopId = operatorId(c);
  const { source, signature } = await readLogo(c);
  let logo: string | null;
  if (signature === undefined) {
    logo = await compactLogo(source);
  } else {
    if (
      !source ||
      typeof signature !== "string" ||
      !/^[a-f0-9]{64}$/.test(signature) ||
      !timingSafeEqual(
        Buffer.from(signature, "hex"),
        Buffer.from(previewSignature(c.get("adminId"), shopId, source), "hex"),
      )
    )
      throw new HttpError(422, "Bitte lade die Logo-Vorschau erneut.", "INVALID_LOGO_PREVIEW");
    logo = source;
  }
  await db.transaction(async (tx) => {
    // Serialize with operator edits. Their revision already hashes the logo,
    // while the dashboard form version covers a separate set of fields.
    const [shop] = await tx
      .select({ id: shops.id })
      .from(shops)
      .where(eq(shops.id, shopId))
      .for("update");
    if (!shop) throw missing();
    const [existing] = await tx
      .select({ logo: operatorProfiles.logo })
      .from(operatorProfiles)
      .where(eq(operatorProfiles.shopId, shopId));
    const previous = existing?.logo ?? null;
    if (previous === logo) return;
    await tx.insert(operatorHistory).values({
      shopId,
      actor: "editorial",
      changes: { logo: { before: previous && digest(previous), after: logo && digest(logo) } },
    });
    await tx
      .insert(operatorProfiles)
      .values({ shopId, logo })
      .onConflictDoUpdate({ target: operatorProfiles.shopId, set: { logo } });
  });
  return ok(c, { logo });
});
