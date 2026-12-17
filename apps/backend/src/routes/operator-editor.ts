import { Hono } from "hono";
import { z } from "zod";

import { db } from "../db/client.js";
import { HttpError, ok } from "../lib/http.js";
import { rateLimit } from "../middleware/rate-limit.js";
import { authorizeEditor } from "../services/editorial-access.js";
import { confirmDeletion, requestDeletion } from "../services/operator-delete.js";
import {
  processEditorLogo,
  readOperatorEditor,
  saveOperatorEditor,
} from "../services/operator-editor.js";
import { exportOperatorShop } from "../services/operator-export.js";
import {
  clearOperatorCookies,
  editorGuard,
  editorSession,
  operatorError,
  operatorGuard,
  operatorId,
  operatorSession,
} from "./operator.js";

export const operatorEditorRoutes = new Hono<{ Variables: { requestId: string } }>();
operatorEditorRoutes.onError(operatorError);

operatorEditorRoutes.get("/:id", editorGuard, async (c) => {
  const id = operatorId(c);
  return ok(c, await readOperatorEditor(id, editorSession(c, id)));
});

operatorEditorRoutes.post("/:id", editorGuard, async (c) => {
  const id = operatorId(c);
  const body = await c.req.json<unknown>().catch(() => null);
  return ok(c, await saveOperatorEditor(id, editorSession(c, id), body, c.get("requestId")));
});

operatorEditorRoutes.post("/:id/export", editorGuard, async (c) => {
  const id = operatorId(c);
  const input = z
    .object({})
    .strict()
    .safeParse(await c.req.json().catch(() => null));
  if (!input.success) throw new HttpError(422, "Ungültige Exportanfrage.", "OPERATOR_INVALID");
  return ok(c, await exportOperatorShop(id, editorSession(c, id)));
});

const previewBody = z.object({ source: z.string().trim().min(1).max(7_000_000) }).strict();
const previewLimit = rateLimit({ max: 10, windowMs: 60_000 });

operatorEditorRoutes.post(
  "/:id/logo-preview",
  editorGuard,
  async (c, next) => {
    const result = await previewLimit(c, next);
    if (result?.status === 429)
      throw new HttpError(429, "Bitte versuche es später erneut.", "OPERATOR_RATE_LIMIT");
    return result;
  },
  async (c) => {
    const id = operatorId(c);
    await db.transaction((tx) => authorizeEditor(tx, id, editorSession(c, id)));
    const body = previewBody.safeParse(await c.req.json<unknown>().catch(() => null));
    if (!body.success)
      throw new HttpError(
        422,
        "Bitte gib eine Bildadresse an oder lade ein Logo hoch.",
        "INVALID_LOGO",
      );
    return ok(c, { logo: await processEditorLogo(id, body.data.source, editorSession(c, id)) });
  },
);

const revision = z.string().regex(/^[a-f0-9]{64}$/);
const deletionRequest = z.object({ revision }).strict();
const deletionConfirmation = deletionRequest.extend({
  challenge: z.string().regex(/^[a-f0-9]{64}$/),
  code: z.string().regex(/^[0-9]{8}$/),
  confirmed: z.literal(true),
});
operatorEditorRoutes.post("/:id/delete-request", operatorGuard, async (c) => {
  const id = operatorId(c);
  const body = deletionRequest.safeParse(await c.req.json<unknown>().catch(() => null));
  if (!body.success) throw new HttpError(422, "Bitte lade den Eintrag neu.", "OPERATOR_INVALID");
  return ok(c, await requestDeletion(id, operatorSession(c, id), body.data.revision));
});
operatorEditorRoutes.post("/:id/delete", operatorGuard, async (c) => {
  const id = operatorId(c);
  const body = deletionConfirmation.safeParse(await c.req.json<unknown>().catch(() => null));
  if (!body.success)
    throw new HttpError(422, "Bitte bestätige die Löschung mit dem Löschcode.", "OPERATOR_INVALID");
  await confirmDeletion(id, operatorSession(c, id), body.data);
  clearOperatorCookies(c, id);
  return ok(c, { deleted: true });
});
