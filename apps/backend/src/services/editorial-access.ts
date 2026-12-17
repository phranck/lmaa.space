import { and, eq, gt, inArray, lt } from "drizzle-orm";

import { db } from "../db/client.js";
import { adminUsers, editorialAccess as access, sessions } from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import {
  authorized,
  binding,
  digest,
  lockedPublicShop,
  secret,
  type Tx,
} from "./operator-access.js";

export type EditorSession = string | { editorial: string };
const expired = () =>
  new HttpError(401, "Bitte öffne den Editor erneut im Dashboard.", "EDITORIAL_EXPIRED");
export const editorialDenied = () =>
  new HttpError(403, "Diese Aktion ist im Redaktionsmodus gesperrt.", "EDITORIAL_FORBIDDEN");

const activeAdmin = () =>
  and(gt(sessions.expiresAt, new Date()), inArray(adminUsers.role, ["admin", "owner"]));

export function issueEditorTicket(id: number, sessionId: string) {
  return db.transaction(async (tx) => {
    const shop = await lockedPublicShop(tx, id);
    if (!shop || !sessionId) throw expired();
    const [session] = await tx
      .select({ id: sessions.id })
      .from(sessions)
      .innerJoin(adminUsers, eq(adminUsers.id, sessions.adminUserId))
      .where(and(eq(sessions.id, sessionId), activeAdmin()))
      .for("share");
    if (!session) throw expired();
    await tx.delete(access).where(lt(access.expiresAt, new Date()));
    const ticket = secret();
    await tx.insert(access).values({
      shopId: id,
      sessionId,
      digest: digest(ticket),
      kind: "ticket",
      binding: binding(shop),
      expiresAt: new Date(Date.now() + 60_000),
    });
    return { ticket };
  });
}

// Lock the shop first on every path. The ticket exchange, revocation and saves
// serialize on this row. Dashboard logout or role changes also end access.
async function verify(tx: Tx, id: number, token: string, kind: "ticket" | "session") {
  const shop = await lockedPublicShop(tx, id);
  if (!shop) throw expired();
  const [credential] = await tx
    .select({ digest: access.digest })
    .from(access)
    .innerJoin(sessions, eq(sessions.id, access.sessionId))
    .innerJoin(adminUsers, eq(adminUsers.id, sessions.adminUserId))
    .where(
      and(
        eq(access.digest, digest(token)),
        eq(access.shopId, id),
        eq(access.kind, kind),
        eq(access.binding, binding(shop)),
        gt(access.expiresAt, new Date()),
        activeAdmin(),
      ),
    )
    .for("share");
  if (!credential) throw expired();
  return shop;
}

export function exchangeEditorTicket(id: number, ticket: string) {
  return db.transaction(async (tx) => {
    await verify(tx, id, ticket, "ticket");
    const token = secret();
    const [issued] = await tx
      .update(access)
      .set({
        digest: digest(token),
        kind: "session",
        expiresAt: new Date(Date.now() + 30 * 60_000),
      })
      .where(
        and(eq(access.digest, digest(ticket)), eq(access.kind, "ticket"), eq(access.shopId, id)),
      )
      .returning({ id: access.shopId });
    if (!issued) throw expired();
    return { token };
  });
}

export function authorizeEditor(tx: Tx, id: number, session: EditorSession) {
  return typeof session === "string"
    ? authorized(tx, id, session)
    : verify(tx, id, session.editorial, "session");
}

export async function logoutEditorial(id: number, token: string) {
  await db
    .delete(access)
    .where(
      and(eq(access.shopId, id), eq(access.kind, "session"), eq(access.digest, digest(token))),
    );
}
