import { type Context, Hono } from "hono";

import {
  bounceFilterSchema,
  containsDeletionEmail,
  deletionEmailMessage,
  deleteReasonUpdateSchema,
  ogImageUpdateSchema,
  previewImageSchema,
  shopBodySchema,
  shopDeleteBodySchema,
  shopHistoryQuerySchema,
  adminShopUpdateSchema,
  visibilityFilterSchema,
  visibilityUpdateSchema,
} from "@lmaa/contracts";

import { CACHE_NONE } from "../../lib/cache-control.js";
import { fail, HttpError, ok } from "../../lib/http.js";
import { logger } from "../../lib/logger.js";
import { parseId } from "../../lib/validate.js";
import { type AuthVariables, requireAdmin } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate-request.js";
import {
  getAdminShopById,
  getShopVisibilityCounts,
  listAdminShops,
} from "../../repositories/admin-shops.js";
import { listShopHistory } from "../../repositories/shop-history.js";
import {
  changeManagedAdminShopVisibility,
  createManagedAdminShop,
  deleteManagedAdminShop,
  previewAdminShopImage,
  refetchAdminShopImage,
  setManagedAdminShopOgImage,
  updateManagedAdminShop,
  updateManagedAdminShopDeleteReason,
} from "../../services/admin-shops.js";

/**
 * Admin shop management routes (CRUD, visibility, image helpers).
 */
type ShopEnv = { Variables: AuthVariables & { requestId: string } };
export const shopsRoutes = new Hono<ShopEnv>();

function canReadBounces(c: Context<ShopEnv>) {
  const role = c.get("role");
  return role === "admin" || role === "owner";
}

function rejectBounceFilter(c: Context<ShopEnv>, status: 400 | 403) {
  const code = status === 400 ? "INVALID_BOUNCE_FILTER" : "BOUNCE_FILTER_FORBIDDEN";
  const message =
    status === 400 ? "Invalid bounce filter" : "Bounce filters require administrator access";
  const errorId = crypto.randomUUID();
  logger.info(
    {
      requestId: c.var.requestId,
      operation: "admin.shops.list",
      code,
      errorId,
      status,
      outcome: "rejected",
      cause: message,
    },
    "Shop filter rejected",
  );
  return c.json({ error: { code, message, errorId } }, status);
}

shopsRoutes.get("/shops", async (c) => {
  const visibilityFilter = c.req.query("visibility");
  const parsedVisibility = visibilityFilter
    ? visibilityFilterSchema.safeParse(visibilityFilter)
    : null;

  if (parsedVisibility && !parsedVisibility.success) {
    return fail(c, 400, "Invalid visibility filter");
  }

  const visibilityValue = parsedVisibility?.success ? parsedVisibility.data : undefined;
  const bounce = bounceFilterSchema.safeParse(c.req.query("bounce") ?? "all");
  if (!bounce.success) return rejectBounceFilter(c, 400);
  const allowed = canReadBounces(c);
  if (!allowed && bounce.data !== "all") return rejectBounceFilter(c, 403);
  const rows = allowed
    ? await listAdminShops(visibilityValue, bounce.data)
    : await listAdminShops(visibilityValue);
  return ok(c, rows);
});

shopsRoutes.get("/shops/counts", async (c) => {
  const counts = await getShopVisibilityCounts();
  return ok(c, counts);
});

function historyFailure(c: Context<ShopEnv>, operation: "history" | "delete", error: unknown) {
  const errorId = crypto.randomUUID();
  const code = operation === "history" ? "SHOP_HISTORY_FAILED" : "SHOP_DELETION_FAILED";
  const message =
    operation === "history"
      ? "Shop-Historie konnte nicht geladen werden."
      : "Shop konnte nicht gelöscht werden.";
  logger.error(
    {
      requestId: c.var.requestId,
      operation: "admin.shops." + operation,
      code,
      errorId,
      status: 500,
      outcome: "failed",
      cause: error instanceof Error ? error.name : "Unknown error",
    },
    "Shop history operation failed",
  );
  return c.json({ error: { code, errorId, message } }, 500);
}

shopsRoutes.get("/shops/history", requireAdmin, async (c) => {
  c.header("Cache-Control", CACHE_NONE);
  const input = shopHistoryQuerySchema.safeParse(c.req.query());
  if (!input.success) {
    const errorId = crypto.randomUUID();
    const code = "INVALID_SHOP_HISTORY_QUERY";
    logger.info(
      {
        requestId: c.var.requestId,
        operation: "admin.shops.history",
        errorId,
        code,
        status: 400,
        outcome: "rejected",
        cause: "Invalid history filter",
      },
      "Shop history rejected",
    );
    return c.json({ error: { code, errorId, message: "Invalid history filter" } }, 400);
  }
  try {
    return ok(c, await listShopHistory(input.data));
  } catch (error) {
    return historyFailure(c, "history", error);
  }
});

shopsRoutes.get("/shops/:id", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return fail(c, 400, "Invalid id");
  const row = await getAdminShopById(id, canReadBounces(c));
  if (!row) return fail(c, 404, "Shop not found");
  return ok(c, row);
});

shopsRoutes.post("/shops", requireAdmin, validate("json", shopBodySchema), async (c) => {
  const body = c.req.valid("json");
  const result = await createManagedAdminShop(body);
  if (!result.ok) {
    c.status(409);
    return c.json({
      error: {
        message: "A shop or submission for this domain already exists.",
        code: "DOMAIN_CONFLICT",
        conflictStatus: result.conflictStatus,
        conflictShopName: result.conflictShopName,
      },
    });
  }
  return ok(c, result.shop, 201);
});

const updateShopHandler = validate("json", adminShopUpdateSchema);

shopsRoutes.on(["PUT", "PATCH"], "/shops/:id", requireAdmin, updateShopHandler, async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return fail(c, 400, "Invalid id");
  const body = c.req.valid("json");
  try {
    const result = await updateManagedAdminShop(id, body);
    if (!result.ok) return fail(c, 404, "Shop not found");
    return ok(c, result.shop);
  } catch (error) {
    if (!(error instanceof HttpError) || error.code !== "SHOP_STALE") throw error;
    const errorId = crypto.randomUUID();
    logger.info(
      {
        requestId: c.var.requestId,
        errorId,
        code: error.code,
        status: 409,
        operation: "admin.shop.update",
        shopId: id,
        outcome: "rejected",
        cause: "Shop version changed",
      },
      "Stale shop update",
    );
    return c.json({ error: { code: error.code, message: error.message, errorId } }, 409);
  }
});

shopsRoutes.delete(
  "/shops/:id",
  requireAdmin,
  validate("json", shopDeleteBodySchema),
  async (c) => {
    const id = parseId(c.req.param("id"));
    if (!id) return fail(c, 400, "Invalid id");

    const { reason, wasReported, mode, notes, publicReason } = c.req.valid("json");

    if (mode === "delete" && [reason, notes, publicReason].some(containsDeletionEmail)) {
      const errorId = crypto.randomUUID();
      const code = "SHOP_DELETION_EMAIL";
      logger.info(
        {
          requestId: c.var.requestId,
          operation: "admin.shops.delete",
          errorId,
          code,
          status: 400,
          outcome: "rejected",
          cause: "Email in deletion text",
        },
        "Shop deletion rejected",
      );
      return c.json({ error: { code, errorId, message: deletionEmailMessage } }, 400);
    }
    try {
      const result = await deleteManagedAdminShop(id, {
        mode,
        notes: notes || null,
        publicReason: publicReason || null,
        reason: reason?.trim() || null,
        wasReported,
        adminId: c.get("adminId") ?? null,
      });
      if (!result.ok) return fail(c, 404, "Shop not found");
      return ok(c, { message: result.message });
    } catch (error) {
      return historyFailure(c, "delete", error);
    }
  },
);

// PATCH /admin/shops/:id/visibility — set public, onhold or rejected (use DELETE for deleted)
shopsRoutes.patch("/shops/:id/visibility", requireAdmin, async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return fail(c, 400, "Invalid id");

  const parsedBody = visibilityUpdateSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsedBody.success) {
    return fail(c, 400, "Use 'public', 'onhold' or 'rejected'; for deleting use DELETE");
  }
  const { visibility, rejectionToken, rejectionAdminNote, rejectionLongText } = parsedBody.data;

  const result = await changeManagedAdminShopVisibility(id, visibility, {
    rejectionToken,
    rejectionAdminNote,
    rejectionLongText,
  });
  if (!result.ok) return fail(c, 404, "Shop not found");
  return ok(c, { message: result.message });
});

// PATCH /admin/shops/:id/delete-reason — update reason text for a soft-deleted shop
shopsRoutes.patch("/shops/:id/delete-reason", requireAdmin, async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return fail(c, 400, "Invalid id");

  const parsedBody = deleteReasonUpdateSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsedBody.success) return fail(c, 400, "Invalid body");

  const result = await updateManagedAdminShopDeleteReason(id, parsedBody.data.reason);
  if (!result.ok) return fail(c, 404, "Shop not found");
  return ok(c, { message: "Delete reason updated" });
});

shopsRoutes.post("/shops/:id/refetch-image", requireAdmin, async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return fail(c, 400, "Invalid id");

  const result = await refetchAdminShopImage(id);
  if (!result.ok) return fail(c, 404, "Shop not found");
  return ok(c, { ogImage: result.ogImage });
});

// PATCH /admin/shops/:id/og-image — manually set the OG image URL
shopsRoutes.patch(
  "/shops/:id/og-image",
  requireAdmin,
  validate("json", ogImageUpdateSchema),
  async (c) => {
    const id = parseId(c.req.param("id"));
    if (!id) return fail(c, 400, "Invalid id");
    const { ogImage } = c.req.valid("json");
    await setManagedAdminShopOgImage(id, ogImage);
    return ok(c, { ogImage });
  },
);

shopsRoutes.post(
  "/preview-image",
  requireAdmin,
  validate("json", previewImageSchema),
  async (c) => {
    const { url } = c.req.valid("json");
    const result = await previewAdminShopImage(url);
    return ok(c, result);
  },
);
