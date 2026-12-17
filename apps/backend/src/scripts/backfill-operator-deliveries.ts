import { pathToFileURL } from "node:url";

import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { z } from "zod";

import { operatorMail } from "../db/schema.js";
import { providerMessageDigest, smtp2goId } from "../lib/smtp2go-id.js";
import { recipientDigest } from "../repositories/operator-corrections.js";
import { recordOperatorDelivery } from "../repositories/operator-deliveries.js";
import { assertStaging, readPrivateJson } from "./backfill-operator-bounces.js";

const evidence = z
  .array(
    z
      .object({
        event: z.literal("delivered"),
        email_id: z.string().refine((value) => !!smtp2goId(value)),
        recipient: z.string().trim().email(),
        time: z.string().datetime({ offset: true }).pipe(z.coerce.date()),
      })
      .strict(),
  )
  .min(1);

type Mail = Pick<
  typeof operatorMail.$inferSelect,
  "id" | "providerMessageDigest" | "recipientDigest" | "createdAt"
>;
type Insert = (
  input: Parameters<typeof recordOperatorDelivery>[1],
) => ReturnType<typeof recordOperatorDelivery>;

export async function reconcileDeliveries(
  raw: unknown,
  mails: Mail[],
  insert: Insert,
  apply = false,
) {
  const byMessage = new Map(mails.map((mail) => [mail.providerMessageDigest, mail]));
  const verified = new Map<number, Date>();
  for (const event of evidence.parse(raw)) {
    const mail = byMessage.get(providerMessageDigest(event.email_id));
    // SMTP2GO activity may round to the second. Never infer delivery from timing alone.
    if (
      !mail ||
      mail.recipientDigest !== recipientDigest(event.recipient) ||
      Math.floor(mail.createdAt.getTime() / 1000) > Math.floor(event.time.getTime() / 1000) ||
      event.time.getTime() > Date.now() ||
      (verified.has(mail.id) && verified.get(mail.id)?.getTime() !== event.time.getTime())
    )
      throw new Error("Unverified delivery");
    verified.set(mail.id, event.time);
  }
  const result = { matched: verified.size, inserted: 0, duplicates: 0 };
  if (apply)
    for (const [mailId, deliveredAt] of verified) {
      if ((await insert({ mailId, deliveredAt })) === "inserted") result.inserted++;
      else result.duplicates++;
    }
  return result;
}

async function main() {
  const [file, option, ...extra] = process.argv.slice(2);
  if (!file || extra.length || (option !== undefined && option !== "--apply"))
    throw new Error("Expected private evidence file and optional --apply");
  const url = assertStaging(process.env);
  const raw = await readPrivateJson(file);
  const apply = option === "--apply";
  const client = postgres(url, { max: 1 });
  try {
    const result = await drizzle(client).transaction(
      async (tx) => {
        const mails = await tx
          .select({
            id: operatorMail.id,
            providerMessageDigest: operatorMail.providerMessageDigest,
            recipientDigest: operatorMail.recipientDigest,
            createdAt: operatorMail.createdAt,
          })
          .from(operatorMail)
          .where(
            and(
              eq(operatorMail.outcome, "accepted"),
              inArray(operatorMail.kind, [
                "invitation",
                "approval",
                "notification",
                "notification-repeat",
              ]),
              isNotNull(operatorMail.providerMessageDigest),
            ),
          );
        return reconcileDeliveries(raw, mails, (event) => recordOperatorDelivery(tx, event), apply);
      },
      { isolationLevel: "serializable", accessMode: apply ? "read write" : "read only" },
    );
    console.log(JSON.stringify({ apply, ...result }));
  } finally {
    await client.end();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error("Delivery reconciliation stopped. Verify staging and SMTP2GO evidence.");
    process.exitCode = 1;
  });
}
