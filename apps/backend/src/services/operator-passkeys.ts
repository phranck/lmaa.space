import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { and, eq, gt } from "drizzle-orm";
import { z } from "zod";

import { db } from "../db/client.js";
import { operatorPasskeys as keys, passkeyChallenges as challenges } from "../db/passkey-schema.js";
import type { Shop } from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import {
  authorized,
  binding,
  digest,
  issueSession,
  lockedShop,
  secret,
  type Tx,
} from "./operator-access.js";

const failure = () =>
  new HttpError(
    400,
    "Passkey konnte nicht bestätigt werden. Bitte versuche es erneut oder nutze den E-Mail-Code.",
    "OPERATOR_PASSKEY_INVALID",
  );
const scope = (shop: Shop) => and(eq(keys.shopId, shop.id), eq(keys.binding, binding(shop)));
const userId = (shop: Shop) => Buffer.from(digest("passkey-user:" + binding(shop)), "hex");
const proof = (shop: Shop, nonce: string, session: string) =>
  digest(JSON.stringify(["webauthn", binding(shop), nonce, session]));
const maxKeys = 20;
const response = z.object({
  id: z.string().min(1).max(2048),
  rawId: z.string(),
  type: z.literal("public-key"),
  clientExtensionResults: z.object({}),
});
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }),
  z.object({ action: z.literal("remove"), keyId: z.number().int().positive() }),
  z.object({ action: z.literal("register") }),
  z.object({ action: z.literal("login") }),
  z.object({
    action: z.literal("add"),
    label: z.string().trim().min(1).max(60),
    credential: response.extend({
      response: z.object({ clientDataJSON: z.string(), attestationObject: z.string() }),
    }),
  }),
  z.object({
    action: z.literal("authenticate"),
    credential: response.extend({
      response: z.object({
        clientDataJSON: z.string(),
        authenticatorData: z.string(),
        signature: z.string(),
        userHandle: z.string(),
      }),
    }),
  }),
]);

async function list(tx: Tx, shop: Shop) {
  return tx
    .select({ id: keys.id, label: keys.label, createdAt: keys.createdAt })
    .from(keys)
    .where(scope(shop))
    .orderBy(keys.id);
}

export async function passkeyAction(
  id: number,
  session: string,
  nonce: string,
  input: unknown,
  origin: string,
) {
  const parsed = actionSchema.safeParse(input);
  if (!parsed.success) throw failure();
  const data = parsed.data;
  const { hostname: rpID } = new URL(origin);
  const registration = data.action === "register" || data.action === "add";
  const result = await db.transaction(async (tx) => {
    const shop =
      data.action === "login" || data.action === "authenticate"
        ? await lockedShop(tx, id)
        : await authorized(tx, id, session, data.action !== "list");
    if (data.action === "login") {
      // Return identical options even when the shop has no eligible contact.
      const next = secret();
      const options = await generateAuthenticationOptions({
        rpID,
        challenge: Buffer.from(next, "hex"),
        userVerification: "required",
      });
      if (shop)
        await tx.insert(challenges).values({
          shopId: id,
          digest: proof(shop, next, ""),
          expiresAt: new Date(Date.now() + 120000),
        });
      return { data: { options }, nonce: next };
    }
    if (!shop) return null;
    if (data.action === "list" || data.action === "remove") {
      if (data.action === "remove") {
        const [removed] = await tx
          .delete(keys)
          .where(and(scope(shop), eq(keys.id, data.keyId)))
          .returning({ id: keys.id });
        if (!removed) throw failure();
      }
      return { data: { keys: await list(tx, shop) } };
    }
    if (data.action === "register") {
      const next = secret();
      const challenge = Buffer.from(next, "hex");
      const options = await generateRegistrationOptions({
        rpID,
        rpName: "lmaa.space",
        challenge,
        userID: userId(shop),
        userName: shop.name + " (" + shop.id + ")",
        userDisplayName: shop.name,
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        excludeCredentials: await tx
          .select({ id: keys.credentialId })
          .from(keys)
          .where(scope(shop)),
      });
      await tx.insert(challenges).values({
        shopId: id,
        digest: proof(shop, next, session),
        expiresAt: new Date(Date.now() + 120000),
      });
      return { data: { options }, nonce: next };
    }
    if (!nonce) return null;
    // Return null on a failed proof so consumption commits even for a rejected response.
    const [consumed] = await tx
      .delete(challenges)
      .where(
        and(
          eq(challenges.shopId, id),
          eq(challenges.digest, proof(shop, nonce, registration ? session : "")),
          gt(challenges.expiresAt, new Date()),
        ),
      )
      .returning({ shopId: challenges.shopId });
    if (!consumed) return null;
    const expected = {
      expectedOrigin: origin,
      expectedRPID: rpID,
      expectedChallenge: Buffer.from(nonce, "hex").toString("base64url"),
      requireUserVerification: true,
    };
    if (data.action === "add") {
      const existing = await list(tx, shop);
      if (existing.length >= maxKeys || existing.some((k) => k.label === data.label)) return null;
      const checked = await verifyRegistrationResponse({
        ...expected,
        response: data.credential,
      }).catch(() => null);
      if (!checked?.verified) return null;
      const { credential } = checked.registrationInfo;
      const [added] = await tx
        .insert(keys)
        .values({
          shopId: id,
          binding: binding(shop),
          label: data.label,
          credentialId: credential.id,
          publicKey: Buffer.from(credential.publicKey).toString("base64url"),
          counter: credential.counter,
        })
        .onConflictDoNothing()
        .returning({ id: keys.id });
      if (!added) return null;
      return { data: { keys: await list(tx, shop) } };
    }
    const assertion = data.credential;
    if (assertion.response.userHandle !== userId(shop).toString("base64url")) return null;
    const [key] = await tx
      .select()
      .from(keys)
      .where(and(scope(shop), eq(keys.credentialId, assertion.id)));
    if (!key) return null;
    const checked = await verifyAuthenticationResponse({
      ...expected,
      response: assertion,
      credential: {
        id: key.credentialId,
        publicKey: Buffer.from(key.publicKey, "base64url"),
        counter: key.counter,
      },
    }).catch(() => null);
    if (!checked?.verified) return null;
    await tx
      .update(keys)
      .set({ counter: checked.authenticationInfo.newCounter })
      .where(eq(keys.id, key.id));
    const token = secret();
    await issueSession(tx, shop, token);
    return { data: { ok: true }, token };
  });
  if (!result) throw failure();
  return result;
}
