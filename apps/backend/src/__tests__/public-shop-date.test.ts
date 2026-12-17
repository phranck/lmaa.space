import { PgDialect } from "drizzle-orm/pg-core";
import { expect, it, vi } from "vitest";

import { getFullPublicShopById } from "../repositories/public.js";

const execute = vi.hoisted(() => vi.fn());
vi.mock("../db/client.js", () => ({ db: { execute } }));

it("selects only the latest operator timestamp across all fields for this shop", async () => {
  execute.mockResolvedValueOnce([]);
  await getFullPublicShopById(42);

  const query = new PgDialect().sqlToQuery(execute.mock.calls[0][0]);
  expect(query.sql.replace(/\s+/g, " ")).toContain(
    '(SELECT MAX(created_at) FROM operator_history WHERE shop_id = s.id) AS "operatorUpdatedAt"',
  );
  expect(query.sql).not.toContain("changes");
});
