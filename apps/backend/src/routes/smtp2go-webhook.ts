import { createHash, timingSafeEqual } from "node:crypto";

import { and, eq, inArray } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";

import { env } from "../config/env.js";
import { db } from "../db/client.js";
import { operatorMail } from "../db/schema.js";
import { logger } from "../lib/logger.js";
import { providerMessageDigest, smtp2goId } from "../lib/smtp2go-id.js";
import { recordOperatorBounce } from "../repositories/operator-bounces.js";
import { recordOperatorDelivery } from "../repositories/operator-deliveries.js";
import { repeatKind } from "../services/operator-dispatch.js";

const eventSchema = z.object({
  event: z.string().min(1),
});
const messageSchema = z.object({
  email_id: z.string().transform(smtp2goId),
  time: z.unknown(),
  sendtime: z.unknown().optional(),
});
const deliveryEventSchema = z.discriminatedUnion("event", [
  messageSchema.extend({ event: z.literal("delivered") }),
  messageSchema.extend({
    event: z.literal("bounce"),
    bounce: z.enum(["hard", "soft"]),
    message: z.string().nullish(),
  }),
]);

// SMTP2GO reports UTC. Treat a timestamp without a zone as UTC even on local hosts.
function timestamp(value: unknown) {
  if (typeof value === "number" || (typeof value === "string" && /^\d{10}$/.test(value))) {
    const seconds = Number(value);
    if (Number.isInteger(seconds) && seconds >= 1e9 && seconds < 1e10)
      return new Date(seconds * 1000);
    return;
  }
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|\+00:00| UTC)?$/.test(value)
  )
    return;
  const utc = value.replace(/(Z|\+00:00| UTC)$/, "").replace(" ", "T");
  const date = new Date(utc + "Z");
  if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 19) === utc.slice(0, 19))
    return date;
}

function fail(c: Context, status: 400 | 401 | 413 | 415 | 503, code: string, message: string) {
  const errorId = crypto.randomUUID();
  const details = {
    operation: "smtp2go.webhook",
    requestId: c.get("requestId"),
    status,
    code,
    errorId,
    cause: message,
    outcome: status === 503 ? "retry" : "rejected",
  };
  if (status === 503) logger.error(details, "Webhook unavailable");
  else logger.warn(details, "Webhook rejected");
  return c.json({ error: { code, errorId, message } }, status);
}

function hash(value: string) {
  return createHash("sha256").update(value).digest();
}

export const smtp2goWebhookRoutes = new Hono<{ Variables: { requestId: string } }>();
smtp2goWebhookRoutes.post(
  "/smtp2go",
  async (c, next) => {
    const token = env.SMTP2GO_WEBHOOK_TOKEN;
    if (!token) return fail(c, 503, "WEBHOOK_DISABLED", "Webhook is not configured");
    if (!timingSafeEqual(hash(c.req.header("authorization") ?? ""), hash("Bearer " + token)))
      return fail(c, 401, "WEBHOOK_UNAUTHORIZED", "Invalid webhook credentials");
    if (c.req.header("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
      return fail(c, 415, "WEBHOOK_FORMAT", "Expected JSON");
    await next();
  },
  bodyLimit({
    maxSize: 65536,
    onError: (c) => fail(c, 413, "WEBHOOK_SIZE", "Webhook exceeds size limit"),
  }),
  async (c) => {
    const payload: unknown = await c.req.json().catch(() => null);
    const event = eventSchema.safeParse(payload);
    const invalid = () => fail(c, 400, "WEBHOOK_INVALID", "Invalid SMTP2GO event");
    if (!event.success) return invalid();
    if (event.data.event !== "bounce" && event.data.event !== "delivered") return c.body(null, 204);
    const result = deliveryEventSchema.safeParse(payload);
    if (!result.success || !result.data.email_id) return invalid();
    const occurredAt = timestamp(result.data.time);
    const sentAt = timestamp(result.data.sendtime);
    if (!occurredAt || (result.data.sendtime !== undefined && !sentAt)) return invalid();
    const eventKey = providerMessageDigest(result.data.email_id);
    try {
      const [mail] = await db
        .select({ mailId: operatorMail.id, shopId: operatorMail.shopId })
        .from(operatorMail)
        .where(
          and(
            eq(operatorMail.providerMessageDigest, eventKey),
            eq(operatorMail.outcome, "accepted"),
            inArray(operatorMail.kind, ["invitation", "approval", "notification", repeatKind]),
          ),
        )
        .limit(1);
      if (!mail) {
        // An immediate event can precede the commit of the provider acceptance.
        const age = Date.now() - (sentAt ?? occurredAt).getTime();
        if (age >= -60000 && age < 120000)
          return fail(c, 503, "WEBHOOK_PENDING", "Waiting for mail correlation");
        logger.info(
          {
            operation: `smtp2go.${result.data.event}`,
            requestId: c.get("requestId"),
            status: 204,
            outcome: "unmatched",
          },
          "No matching invitation",
        );
        return c.body(null, 204);
      }
      if (result.data.event === "delivered") {
        await recordOperatorDelivery(db, { mailId: mail.mailId, deliveredAt: occurredAt });
      } else {
        await recordOperatorBounce(db, {
          eventKey,
          shopId: mail.shopId,
          mailId: mail.mailId,
          type: result.data.bounce,
          reason: result.data.message ?? "",
          occurredAt,
        });
      }
      return c.body(null, 204);
    } catch {
      return fail(c, 503, "WEBHOOK_STORAGE", "Unable to record delivery event");
    }
  },
);
