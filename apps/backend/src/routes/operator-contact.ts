import { Hono } from "hono";

import { ok } from "../lib/http.js";
import { confirmContact, denied } from "../services/operator-access.js";
import { operatorError, operatorGuard, operatorId } from "./operator.js";

export const operatorContactRoutes = new Hono<{ Variables: { requestId: string } }>();
operatorContactRoutes.onError(operatorError);

// The editor only submits the fragment after an explicit confirmation.
operatorContactRoutes.post("/:id/confirm", operatorGuard, async (c) => {
  const id = operatorId(c);
  const body = await c.req.json<{ token?: unknown }>().catch(() => null);
  if (typeof body?.token !== "string" || !/^[a-f0-9]{64}$/.test(body.token)) throw denied();
  await confirmContact(id, body.token, c.get("requestId"));
  return ok(c, { ok: true });
});
