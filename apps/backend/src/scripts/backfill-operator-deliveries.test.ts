import { expect, it, vi } from "vitest";

import { providerMessageDigest } from "../lib/smtp2go-id.js";
import { recipientDigest } from "../repositories/operator-corrections.js";
import { reconcileDeliveries } from "./backfill-operator-deliveries.js";

const event = {
  event: "delivered",
  email_id: "m1",
  recipient: "shop@example.test",
  time: "2024-12-17T11:43:09Z",
};
const mail = {
  id: 1,
  providerMessageDigest: providerMessageDigest(event.email_id),
  recipientDigest: recipientDigest(event.recipient),
  createdAt: new Date("2024-12-17T11:43:08.420Z"),
};
it("previews, deduplicates and replays confirmed deliveries by message and recipient", async () => {
  const insert = vi.fn().mockResolvedValueOnce("inserted").mockResolvedValueOnce("duplicate");
  const events = [event, { ...event, recipient: "SHOP@example.test" }];
  expect(await reconcileDeliveries(events, [mail], insert)).toEqual({
    matched: 1,
    inserted: 0,
    duplicates: 0,
  });
  expect(insert).not.toHaveBeenCalled();
  expect(await reconcileDeliveries(events, [mail], insert, true)).toEqual({
    matched: 1,
    inserted: 1,
    duplicates: 0,
  });
  expect(insert).toHaveBeenCalledWith({ mailId: 1, deliveredAt: new Date(event.time) });
  expect(await reconcileDeliveries(events, [mail], insert, true)).toEqual({
    matched: 1,
    inserted: 0,
    duplicates: 1,
  });
});
it.each([
  { event: "processed" },
  { event: "bounce" },
  { recipient: "other@example.test" },
  { email_id: "unknown" },
  { time: "2024-12-17T11:43:00Z" },
  { time: "2024-12-17T11:43:10Z" },
  { time: "2024-12-17T11:43:09" },
  { time: "2099-12-17T11:43:09Z" },
])("rejects inconsistent evidence before any write %j", async (patch) => {
  const insert = vi.fn();
  await expect(
    reconcileDeliveries([event, { ...event, ...patch }], [mail], insert, true),
  ).rejects.toThrow(Error);
  expect(insert).not.toHaveBeenCalled();
});
