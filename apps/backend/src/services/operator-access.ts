import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

import { and, eq, gt, lt, sql } from "drizzle-orm";
import { z } from "zod";

import { env } from "../config/env.js";
import { db } from "../db/client.js";
import {
  operatorAccess as access,
  operatorHistory,
  rateLimitEntries as limits,
  shops,
  type Shop,
} from "../db/schema.js";
import { extractRecipientAddress, isEmailRecipient } from "../lib/email-address.js";
import { HttpError } from "../lib/http.js";
import { logger } from "../lib/logger.js";
import { revokeOperatorAccess } from "../repositories/operator-revoke.js";
import { operatorMessage, stagingCodeAllowed } from "./operator-mail.js";

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export const secret = () => randomBytes(32).toString("hex");
export const digest = (value: string) =>
  createHmac("sha256", env.IP_HASH_SALT)
    .update("operator:" + value)
    .digest("hex");
export const binding = (shop: Shop) =>
  digest(JSON.stringify([shop.id, shop.contactEmail, shop.visibilityChangedAt]));
const future = (minutes: number) => new Date(Date.now() + minutes * 60000);
export const denied = () =>
  new HttpError(
    401,
    "Zugang ungültig oder abgelaufen. Bitte fordere einen neuen Code an.",
    "ACCESS_EXPIRED",
  );
export async function lockedPublicShop(tx: Tx, id: number) {
  const [shop] = await tx.select().from(shops).where(eq(shops.id, id)).for("update");
  return shop?.isActive && shop.visibility === "public" ? shop : null;
}
export async function lockedShop(tx: Tx, id: number) {
  const shop = await lockedPublicShop(tx, id);
  return shop && isEmailRecipient(shop.contactEmail) ? shop : null;
}
async function credential(tx: Tx, shop: Shop, kind: "code" | "session" | "contact", token: string) {
  const [row] = await tx
    .select()
    .from(access)
    .where(
      and(
        eq(access.shopId, shop.id),
        eq(access.kind, kind),
        kind === "contact" ? undefined : eq(access.binding, binding(shop)),
        eq(access.digest, digest(token)),
        gt(access.expiresAt, new Date()),
      ),
    );
  return row;
}
export async function authorized(tx: Tx, id: number, token: string, recent = false) {
  const shop = await lockedShop(tx, id);
  if (!shop || !token) throw denied();
  const session = await credential(tx, shop, "session", token);
  if (!session) throw denied();
  if (recent && session.expiresAt.getTime() <= future(sessionMinutes - 5).getTime())
    throw new HttpError(
      401,
      "Bitte melde dich erneut an, um Passkeys zu verwalten.",
      "OPERATOR_REAUTH",
    );
  return shop;
}
// Single-statement increments are shared by all backend processes. A denied
// request must not roll back earlier buckets or a failed code attempt.
async function take(key: string, max: number, minutes: number, writer: Pick<Tx, "insert"> = db) {
  const now = new Date();
  const resetAt = future(minutes);
  const expired = sql`${limits.resetAt} <= ${now.toISOString()}`;
  const [accepted] = await writer
    .insert(limits)
    .values({ key: "operator:" + key, count: 1, resetAt })
    .onConflictDoUpdate({
      target: limits.key,
      set: {
        count: sql`case when ${expired} then 1 else ${limits.count}+1 end`,
        resetAt: sql`case when ${expired} then excluded.reset_at else ${limits.resetAt} end`,
      },
      setWhere: sql`${expired} or ${limits.count} < ${max}`,
    })
    .returning({ key: limits.key });
  if (!accepted)
    throw new HttpError(429, "Bitte versuche es später erneut.", "OPERATOR_RATE_LIMIT");
}
export async function limitAccess(action: "request" | "verify", id: number, ip: string) {
  const send = action === "request";
  await take(action + ":ip:" + digest(ip), send ? 10 : 30, 15);
  // Serialize shop buckets with erasure. IP quotas still apply to missing shops.
  await db.transaction(async (tx) => {
    if (!(await lockedPublicShop(tx, id))) return;
    if (send) await take("cooldown:" + id, 1, 1, tx);
    await take(action + ":shop:" + id, send ? 3 : 15, 15, tx);
  });
}
export async function requestCode(id: number, challenge: string, requestId?: string) {
  const delivery = await db.transaction(async (tx) => {
    const current = await lockedShop(tx, id);
    if (!current || (env.NODE_ENV === "development" && !stagingCodeAllowed(current))) return;
    const code = randomInt(10000000, 100000000).toString();
    const existing = and(
      eq(access.shopId, id),
      eq(access.kind, "code"),
      eq(access.binding, binding(current)),
    );
    await tx.delete(access).where(existing);
    await tx.delete(access).where(and(eq(access.shopId, id), lt(access.expiresAt, new Date())));
    await tx.insert(access).values({
      shopId: id,
      kind: "code",
      digest: digest(challenge + code),
      binding: binding(current),
      expiresAt: future(10),
    });
    return { shop: current, code };
  });
  // Keep provider latency and outcome out of the public response.
  if (delivery) {
    const { shop, code } = delivery;
    void operatorMessage(shop, shop.contactEmail, "code", { code })
      .then((outcome) => {
        if (outcome === "failed" || outcome === "unknown") reportDelivery(outcome);
      })
      .catch(() => reportDelivery("unknown"));
  }
  function reportDelivery(outcome: string) {
    logger.error(
      {
        requestId,
        shopId: id,
        operation: "operator.request",
        status: 500,
        errorId: crypto.randomUUID(),
        code: "OPERATOR_MAIL_FAILED",
        outcome,
        cause: "Code delivery incomplete",
      },
      "Operator code delivery failed",
    );
  }
}
export async function logout(id: number, token: string) {
  if (!token) return;
  await db.transaction(async (tx) => {
    await lockedShop(tx, id);
    await tx
      .delete(access)
      .where(
        and(eq(access.shopId, id), eq(access.kind, "session"), eq(access.digest, digest(token))),
      );
  });
}
const sessionMinutes = 30;
export async function issueSession(tx: Tx, shop: Shop, token: string) {
  await tx.insert(access).values({
    shopId: shop.id,
    kind: "session",
    binding: binding(shop),
    digest: digest(token),
    expiresAt: future(sessionMinutes),
  });
}
export function limitPasskey(ip: string) {
  return take("passkey:ip:" + digest(ip), 30, 15);
}
export async function login(id: number, challenge: string, code: string) {
  const session = secret();
  const success = await db.transaction(async (tx) => {
    const shop = await lockedShop(tx, id);
    if (!shop) return false;
    const [row] = await tx
      .update(access)
      .set({ attempts: sql`${access.attempts}+1` })
      .where(
        and(
          eq(access.shopId, id),
          eq(access.kind, "code"),
          lt(access.attempts, 5),
          gt(access.expiresAt, new Date()),
          eq(access.binding, binding(shop)),
        ),
      )
      .returning();
    if (
      !row ||
      row.binding !== binding(shop) ||
      !timingSafeEqual(Buffer.from(row.digest), Buffer.from(digest(challenge + code)))
    )
      return false;
    await tx.delete(access).where(eq(access.digest, row.digest));
    await issueSession(tx, shop, session);
    return true;
  });
  if (!success) throw denied();
  return session;
}
const contactBinding = (shop: Shop, nextEmail: string) =>
  digest(JSON.stringify([binding(shop), nextEmail]));
const contactAddress = z.string().email().max(254);

// Caller holds the shop row lock until the edit commits. Only then may
// the returned token be sent to nextEmail via operatorMessage(..., "confirm", { token }).
export async function stageContact(tx: Tx, shop: Shop, nextEmail: string) {
  if (
    !contactAddress.safeParse(nextEmail).success ||
    extractRecipientAddress(shop.contactEmail)?.toLowerCase() === nextEmail.toLowerCase()
  )
    throw new HttpError(400, "Bitte gib eine neue gültige E-Mail-Adresse an.", "OPERATOR_CONTACT");
  const token = secret();
  await tx.delete(access).where(and(eq(access.shopId, shop.id), eq(access.kind, "contact")));
  await tx.insert(access).values({
    shopId: shop.id,
    kind: "contact",
    binding: contactBinding(shop, nextEmail),
    nextEmail,
    digest: digest(token),
    expiresAt: future(30),
  });
  return token;
}
export async function confirmContact(id: number, token: string, requestId?: string) {
  const previous = await db.transaction(async (tx) => {
    const shop = await lockedShop(tx, id);
    if (!shop) throw denied();
    const pending = await credential(tx, shop, "contact", token);
    if (!pending?.nextEmail || pending.binding !== contactBinding(shop, pending.nextEmail))
      throw denied();
    await tx
      .update(shops)
      .set({
        contactEmail: pending.nextEmail,
        updatedAt: new Date(Math.max(Date.now(), shop.updatedAt.getTime() + 1)),
      })
      .where(eq(shops.id, id));
    await revokeOperatorAccess(tx, id);
    await tx.insert(operatorHistory).values({
      shopId: id,
      changes: { contactEmail: { before: shop.contactEmail, after: pending.nextEmail } },
    });
    return shop;
  });
  // A delivery failure cannot undo the committed change or make the link reusable.
  const outcome = await operatorMessage(previous, previous.contactEmail, "changed").catch(
    () => "unknown" as const,
  );
  if (outcome === "failed" || outcome === "unknown")
    logger.error(
      {
        requestId,
        shopId: id,
        operation: "operator.changed",
        status: 500,
        errorId: crypto.randomUUID(),
        code: "OPERATOR_MAIL_FAILED",
        outcome,
        cause: "Contact notification incomplete",
      },
      "Operator contact notification failed",
    );
  return outcome;
}
