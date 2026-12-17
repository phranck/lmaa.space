import { PgDialect } from "drizzle-orm/pg-core";
import { expect, it, vi } from "vitest";

import { getFullPublicShopById } from "../repositories/public.js";

const execute = vi.hoisted(() => vi.fn());
vi.mock("../db/client.js", () => ({ db: { execute } }));

it("selects the latest edit and its role together with a stable tie breaker for this shop", async () => {
  execute.mockResolvedValueOnce([]);
  await getFullPublicShopById(42);

  const query = new PgDialect().sqlToQuery(execute.mock.calls[0][0]);
  expect(query.sql.replace(/\s+/g, " ")).toContain(
    `(SELECT json_build_object('actor', actor, 'at', created_at) FROM operator_history WHERE shop_id = s.id ORDER BY created_at DESC, id DESC LIMIT 1) AS "lastEdit"`,
  );
  expect(query.sql).not.toContain("changes");
});
