import { and, eq } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { z } from "zod";

import { env } from "../../config/env.js";
import { db } from "../../db/client.js";
import { operatorProfiles, shops, shopSlugs } from "../../db/schema.js";
import { CACHE_NONE } from "../../lib/cache-control.js";
import { extractRecipientAddress } from "../../lib/email-address.js";
import { HttpError, ok } from "../../lib/http.js";
import { requireAdmin, type AuthVariables } from "../../middleware/auth.js";
import { listCorrectedInvitations } from "../../repositories/operator-corrections.js";
import {
  campaignTemplates,
  saveCampaignTemplate,
} from "../../services/operator-campaign-template.js";
import { campaign, inviteOperator, reconcileInvitation } from "../../services/operator-mail.js";
import {
  correctedConfirmation,
  notifyCorrectedOperator,
} from "../../services/operator-notification.js";
import { operatorError, operatorId } from "../operator.js";

function loopback(value: string) {
  const url = URL.parse(value);
  return (
    !!url &&
    ["http:", "https:"].includes(url.protocol) &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  );
}

function localPreview(c: Context) {
  if (env.NODE_ENV !== "development") return false;
  const database = URL.parse(env.DATABASE_URL);
  const origin = c.req.header("origin");
  return (
    database &&
    ["postgres:", "postgresql:"].includes(database.protocol) &&
    database.hostname === "macserver.fritz.box" &&
    (database.port || "5432") === "5432" &&
    database.pathname === "/lmaa" &&
    !database.search &&
    !database.hash &&
    loopback(env.FRONTEND_URL) &&
    loopback(env.DASHBOARD_URL) &&
    loopback(c.req.url) &&
    (!origin || origin === new URL(env.DASHBOARD_URL).origin) &&
    !c.req.header("forwarded") &&
    !c.req.header("x-forwarded-host")
  );
}

// The mail service intentionally refuses non-production campaigns. This
// read-only projection is checked for parity against the production listing.
async function previewShops() {
  const rows = await db
    .select({
      id: shops.id,
      name: shops.name,
      email: shops.contactEmail,
      slug: shopSlugs.slug,
      state: operatorProfiles.invitationState,
      at: operatorProfiles.attemptedAt,
    })
    .from(shops)
    .leftJoin(operatorProfiles, eq(operatorProfiles.shopId, shops.id))
    .leftJoin(shopSlugs, eq(shopSlugs.shopId, shops.id))
    .where(and(eq(shops.visibility, "public"), eq(shops.isActive, true)))
    .orderBy(shops.id);
  const staleBefore = Date.now() - 10 * 60_000;
  return rows.map(({ id, name, email, slug, state, at }) => {
    const status = () => {
      if (state === "sending") return at && at.getTime() < staleBefore ? "unknown" : "sending";
      if (state === "unknown" || state === "accepted") return state;
      if (!extractRecipientAddress(email)) return "missing";
      if (!slug) return "skipped";
      return state === "failed" ? "failed" : "pending";
    };
    return { id, name, at, state: status() };
  });
}

function mode(c: Context) {
  if (process.env.LOCAL_STAGING === "true") return localPreview(c) ? "preview" : null;
  const origin = c.req.header("origin");
  return env.NODE_ENV === "production" &&
    process.env.OPERATOR_CAMPAIGN_ENABLED === "true" &&
    process.env.OPERATOR_EMAIL_ENABLED === "true" &&
    (!origin || origin === new URL(env.DASHBOARD_URL).origin)
    ? "live"
    : null;
}

const selection = z
  .object({
    templateId: z.number().int().positive().max(2147483647),
    revision: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
const previewSelection = selection.extend({
  templateId: z
    .string()
    .regex(/^[1-9]\d{0,9}$/)
    .transform(Number)
    .pipe(selection.shape.templateId),
});
const action = z.discriminatedUnion("action", [
  selection.extend({ action: z.literal("invite") }),
  selection.extend({
    action: z.literal("corrected"),
    confirmation: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  selection.extend({ action: z.literal("retry"), at: z.string().datetime() }),
  z
    .object({
      action: z.literal("reconcile"),
      at: z.string().datetime(),
      confirmed: z.enum(["accepted", "failed"]),
    })
    .strict(),
]);

export const operatorCampaignRoutes = new Hono<{
  Variables: AuthVariables & { requestId: string };
}>();
operatorCampaignRoutes.onError(operatorError);
operatorCampaignRoutes.use(
  "*",
  async (c, next) => {
    c.header("Cache-Control", CACHE_NONE);
    await next();
  },
  requireAdmin,
);
operatorCampaignRoutes.get("/mode", (c) => ok(c, mode(c)));
operatorCampaignRoutes.get("/", async (c) => {
  const currentMode = mode(c);
  if (currentMode === "preview") return ok(c, await previewShops());
  if (!currentMode) throw new HttpError(403, "Kampagne gesperrt.", "CAMPAIGN_DISABLED");
  return ok(c, await campaign());
});

operatorCampaignRoutes.get("/corrected", async (c) => {
  const currentMode = mode(c);
  if (!currentMode) throw new HttpError(403, "Kampagne gesperrt.", "CAMPAIGN_DISABLED");
  const input = previewSelection.safeParse(c.req.query());
  if (!input.success)
    throw new HttpError(400, "Ungültige Vorlagenauswahl.", "CAMPAIGN_TEMPLATE_INVALID");
  const { saved, templates } = await campaignTemplates();
  const selected = templates.find((t) => (saved === null ? t.isDefault : String(t.id) === saved));
  if (
    !selected ||
    selected.id !== input.data.templateId ||
    selected.revision !== input.data.revision
  )
    throw new HttpError(
      409,
      "Die Kampagnenvorlage hat sich geändert. Bitte aktualisieren.",
      "CAMPAIGN_TEMPLATE_STALE",
    );
  if (selected.issues.length)
    throw new HttpError(
      422,
      "Vorlage ungeeignet. Prüfe den Editorlink und die Platzhalter.",
      "CAMPAIGN_TEMPLATE_INVALID",
    );
  const rows = await listCorrectedInvitations(db);
  return ok(
    c,
    rows.map((row) => ({
      id: row.shopId,
      name: row.name,
      recipient: row.recipient,
      confirmation:
        currentMode === "live" ? correctedConfirmation(c.get("adminId"), row, input.data) : null,
    })),
  );
});

operatorCampaignRoutes.get("/templates", async (c) => {
  if (!mode(c)) throw new HttpError(403, "Kampagne gesperrt.", "CAMPAIGN_DISABLED");
  return ok(c, await campaignTemplates());
});

function requireWrite(c: Context, expected: "live" | "preview" | null) {
  if (
    !expected ||
    c.req.query("mode") !== expected ||
    !c.req.header("origin") ||
    !/^application\/json(?:;|$)/i.test(c.req.header("content-type") ?? "")
  )
    throw new HttpError(403, "Kampagne gesperrt.", "CAMPAIGN_DISABLED");
}

operatorCampaignRoutes.put("/templates", async (c) => {
  requireWrite(c, mode(c));
  const input = selection.safeParse(await c.req.json().catch(() => null));
  if (!input.success)
    throw new HttpError(400, "Ungültige Vorlagenauswahl.", "CAMPAIGN_TEMPLATE_INVALID");
  await saveCampaignTemplate(input.data);
  return ok(c, { saved: String(input.data.templateId) });
});

// Each request advances exactly one reviewed shop. Closing or pausing the
// dashboard leaves no background worker that could drain another batch.
operatorCampaignRoutes.post("/:id", async (c) => {
  requireWrite(c, mode(c) === "live" ? "live" : null);
  const id = operatorId(c);
  const input = action.safeParse(await c.req.json().catch(() => null));
  if (!input.success) throw new HttpError(400, "Ungültige Kampagnenaktion.", "CAMPAIGN_ACTION");
  const body = input.data;
  if (body.action === "corrected") {
    const { templateId, revision, confirmation } = body;
    const state = await notifyCorrectedOperator(id, c.get("adminId"), {
      templateId,
      revision,
      confirmation,
    });
    return ok(c, { state });
  }
  if (body.action === "reconcile") {
    if (!(await reconcileInvitation(id, new Date(body.at), body.confirmed === "accepted")))
      throw new HttpError(
        409,
        "Versandstatus hat sich geändert. Bitte aktualisieren.",
        "CAMPAIGN_STALE",
      );
    return ok(c, { state: "reconciled" });
  }
  const state = await inviteOperator(id, "invitation", body.action === "retry", {
    template: body,
    at: body.action === "retry" ? new Date(body.at) : null,
  });
  return ok(c, { state: state ?? "skipped" });
});
