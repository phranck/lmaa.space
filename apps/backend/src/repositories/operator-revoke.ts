import { eq } from "drizzle-orm";

import { operatorPasskeys, passkeyChallenges } from "../db/passkey-schema.js";
import { operatorAccess } from "../db/schema.js";
import type { Tx } from "../services/operator-access.js";

// Always called with the shop locked, including when a contact is changed back.
export async function revokeOperatorAccess(tx: Tx, id: number) {
  await tx.delete(operatorAccess).where(eq(operatorAccess.shopId, id));
  await tx.delete(operatorPasskeys).where(eq(operatorPasskeys.shopId, id));
  await tx.delete(passkeyChallenges).where(eq(passkeyChallenges.shopId, id));
}
