import { randomInt, timingSafeEqual } from "node:crypto";

import { and, desc, eq, gt, inArray, lt, ne, or, sql, type SQLWrapper } from "drizzle-orm";

import { isActiveReviewJobState } from "@lmaa/shared";

import { env } from "../config/env.js";
import { db } from "../db/client.js";
import {
  operatorAccess as access,
  rateLimitEntries as limits,
  formSubmissions,
  operatorHistory,
  operatorMail,
  operatorProfiles,
  shopReminders,
  reviewJobs,
  shops,
  submissions,
  type Shop,
} from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import { recordShopDeletion } from "../repositories/shop-history.js";
import { authorized, digest, secret, type Tx } from "./operator-access.js";
import { repeatKind, testKind, staleAfter } from "./operator-dispatch.js";
import { checkRevision, snapshot, takeEditorQuota } from "./operator-editor.js";
import { operatorMessage, stagingCodeAllowed } from "./operator-mail.js";

// Migration 0088 matched exact addresses, including their paths. These
// comparisons can veto erasure but can never authorize a second deletion.
const address = (value: SQLWrapper) =>
  sql<string>`lower(regexp_replace(regexp_replace(${value}, '^https?://(www[.])?', ''), '/+$', ''))`;
const manualReview = () =>
  new HttpError(
    409,
    "Wir können die Daten nicht automatisch löschen. Bitte wende dich zur Prüfung an die Redaktion.",
    "OPERATOR_DELETE_REVIEW",
  );

async function ensureUnambiguous(tx: Tx, shop: Shop) {
  const urls = new Set([shop.url]);
  const history = await tx
    .select({ changes: operatorHistory.changes, actor: operatorHistory.actor })
    .from(operatorHistory)
    .where(eq(operatorHistory.shopId, shop.id))
    .orderBy(desc(operatorHistory.id));
  for (const { changes } of history) {
    for (const url of [changes.url?.before, changes.url?.after])
      if (typeof url === "string") urls.add(url);
  }
  if (shop.submissionId !== null) {
    const [submission] = await tx
      .select({ status: submissions.status, url: submissions.shopUrl })
      .from(submissions)
      .where(eq(submissions.id, shop.submissionId))
      .for("update");
    if (submission?.status !== "approved") throw manualReview();
    urls.add(submission.url);
    const jobs = await tx
      .select({ state: reviewJobs.state, report: reviewJobs.reportState })
      .from(reviewJobs)
      .where(eq(reviewJobs.submissionId, shop.submissionId))
      .for("update");
    if (jobs.some((job) => isActiveReviewJobState(job.state) || job.report === "sending"))
      throw manualReview();
  }
  const matches = (column: SQLWrapper) =>
    inArray(
      address(column),
      [...urls].map((url) => address(sql`${url}`)),
    );
  const [other] = await tx
    .select({ id: shops.id })
    .from(shops)
    .where(and(ne(shops.id, shop.id), matches(shops.url)))
    .limit(1);
  if (other) throw manualReview();
  const [historical] = await tx
    .select({ id: operatorHistory.id })
    .from(operatorHistory)
    .where(
      and(
        ne(operatorHistory.shopId, shop.id),
        or(
          matches(sql`${operatorHistory.changes}->'url'->>'before'`),
          matches(sql`${operatorHistory.changes}->'url'->>'after'`),
        ),
      ),
    )
    .limit(1);
  if (historical) throw manualReview();
  const [competing] = await tx
    .select({ id: submissions.id })
    .from(submissions)
    .where(
      and(
        eq(submissions.status, "approved"),
        shop.submissionId === null ? undefined : ne(submissions.id, shop.submissionId),
        matches(submissions.shopUrl),
      ),
    )
    .limit(1);
  if (competing) throw manualReview();
  const [copy] = await tx
    .select({ id: formSubmissions.id })
    .from(formSubmissions)
    .where(matches(sql`${formSubmissions.data}->>'shopUrl'`))
    .limit(1);
  if (copy) throw manualReview();

  // Only reverse uninterrupted operator changes. A different "after"
  // means the editorial team assigned a new address in between.
  let verifiedUrl = shop.url;
  for (const { changes, actor } of history) {
    if (!changes.url) continue;
    if (actor === "editorial" || changes.url.after !== verifiedUrl) break;
    if (typeof changes.url.before !== "string") throw manualReview();
    verifiedUrl = changes.url.before;
  }
  return verifiedUrl;
}

// The shop lock serializes new invitations and new reminder inserts. Lock
// existing rows even when idle so no scheduler can claim them mid-deletion.
async function ensureIdle(tx: Tx, id: number) {
  const [profile] = await tx
    .select({ state: operatorProfiles.invitationState })
    .from(operatorProfiles)
    .where(eq(operatorProfiles.shopId, id))
    .for("update");
  const [notification] = await tx
    .select({ id: operatorMail.id })
    .from(operatorMail)
    .where(
      and(
        eq(operatorMail.shopId, id),
        inArray(operatorMail.kind, [repeatKind, testKind]),
        eq(operatorMail.outcome, "sending"),
        gt(operatorMail.createdAt, new Date(Date.now() - staleAfter)),
      ),
    )
    .limit(1)
    .for("update");
  const [reminder] = await tx
    .select({ until: shopReminders.claimedUntil })
    .from(shopReminders)
    .where(eq(shopReminders.shopId, id))
    .for("update");
  if (
    notification ||
    profile?.state === "sending" ||
    (reminder?.until && reminder.until > new Date())
  )
    throw new HttpError(
      409,
      "Für diesen Shop läuft gerade ein Versand. Bitte versuche die Löschung später erneut.",
      "OPERATOR_DELETE_BUSY",
    );
}

async function deletionContext(tx: Tx, id: number, session: string, revision: string) {
  const shop = await authorized(tx, id, session);
  if (env.NODE_ENV === "development" && !stagingCodeAllowed(shop))
    throw new HttpError(
      403,
      "Die Löschung ist für diesen Shop gesperrt.",
      "OPERATOR_DELETE_DISABLED",
    );
  await ensureIdle(tx, id);
  checkRevision(revision, (await snapshot(tx, shop)).revision);
  const verifiedUrl = await ensureUnambiguous(tx, shop);
  const binding = digest(
    JSON.stringify(["delete", id, session, shop.contactEmail, shop.submissionId, revision]),
  );
  const scope = and(eq(access.shopId, id), eq(access.kind, "code"), eq(access.binding, binding));
  return { shop, binding, scope, verifiedUrl };
}

export async function requestDeletion(id: number, session: string, revision: string) {
  const challenge = secret();
  // Login codes never start with zero. Keep the two sets disjoint even by chance.
  const code = randomInt(10_000_000).toString().padStart(8, "0");
  const shop = await db.transaction(async (tx) => {
    const { shop, binding, scope } = await deletionContext(tx, id, session, revision);
    await takeEditorQuota("delete:cooldown:" + id, 1, 1, tx);
    await takeEditorQuota("delete:shop:" + id, 3, 15, tx);
    await tx.delete(access).where(scope);
    await tx.insert(access).values({
      shopId: id,
      kind: "code",
      binding,
      digest: digest("delete:" + challenge + code),
      expiresAt: new Date(Date.now() + 5 * 60_000),
    });
    return shop;
  });
  const result = await operatorMessage(shop, shop.contactEmail, "deletion", { code });
  if (result !== "accepted")
    throw new HttpError(
      502,
      "Der Versand des Löschcodes konnte nicht bestätigt werden. Bitte fordere einen neuen Code an.",
      "OPERATOR_DELETE_MAIL",
    );
  return { challenge };
}

async function eraseShop(tx: Tx, { id, submissionId }: Shop) {
  const keys = [
    "request:shop:",
    "verify:shop:",
    "cooldown:",
    "editor:save:shop:",
    "editor:logo:shop:",
    "editor:geo:shop:",
    "editor:confirm:shop:",
    "editor:delete:shop:",
    "editor:delete:cooldown:",
  ];
  await tx.delete(limits).where(
    inArray(
      limits.key,
      keys.map((key) => "operator:" + key + id),
    ),
  );
  // The unique link points from the shop to the submission, so the shop
  // cascade alone cannot remove the original suggestion and its reviews.
  if (submissionId !== null) {
    const [removed] = await tx
      .delete(submissions)
      .where(eq(submissions.id, submissionId))
      .returning({ id: submissions.id });
    if (!removed) throw new Error("Missing linked submission");
  }
  const [removed] = await tx.delete(shops).where(eq(shops.id, id)).returning({ id: shops.id });
  if (!removed) throw new Error("Missing locked shop");
}

export async function confirmDeletion(
  id: number,
  session: string,
  input: { revision: string; challenge: string; code: string },
) {
  const deleted = await db.transaction(async (tx) => {
    const { shop, scope, verifiedUrl } = await deletionContext(tx, id, session, input.revision);
    const [row] = await tx
      .update(access)
      .set({ attempts: sql`${access.attempts}+1` })
      .where(and(scope, lt(access.attempts, 5), gt(access.expiresAt, new Date())))
      .returning({ digest: access.digest });
    const expected = digest("delete:" + input.challenge + input.code);
    if (!row || !timingSafeEqual(Buffer.from(row.digest), Buffer.from(expected))) return false;
    await recordShopDeletion(tx, { ...shop, url: verifiedUrl }, { type: "self" });
    await eraseShop(tx, shop);
    return true;
  });
  // A failed attempt must commit, too.
  if (!deleted)
    throw new HttpError(
      422,
      "Der Löschcode ist ungültig oder abgelaufen. Bitte prüfe ihn oder fordere einen neuen an.",
      "OPERATOR_DELETE_CODE",
    );
}
