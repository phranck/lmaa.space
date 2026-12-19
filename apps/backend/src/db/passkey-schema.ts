import { bigint, index, integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

import { shops } from "./schema.js";

const shopId = () =>
  integer("shop_id")
    .notNull()
    .references(() => shops.id, { onDelete: "cascade" });

export const operatorPasskeys = pgTable(
  "operator_passkeys",
  {
    id: serial("id").primaryKey(),
    shopId: shopId(),
    binding: text("binding").notNull(),
    label: text("label").notNull(),
    credentialId: text("credential_id").unique().notNull(),
    publicKey: text("public_key").notNull(),
    counter: bigint("counter", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("operator_passkeys_shop").on(t.shopId)],
);

export const passkeyChallenges = pgTable(
  "operator_passkey_challenges",
  {
    digest: text("digest").primaryKey(),
    shopId: shopId(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    index("operator_passkey_challenges_expiry").on(t.expiresAt),
    index("operator_passkey_challenges_shop").on(t.shopId),
  ],
);
