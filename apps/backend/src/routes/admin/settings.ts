import { Hono } from "hono";
import { z } from "zod";

import { SETTINGS_KEYS } from "@lmaa/shared";

import { fail, ok } from "../../lib/http.js";
import { type AuthVariables, requireAdmin } from "../../middleware/auth.js";
import { deleteSetting, getSettings, putSetting } from "../../repositories/app-settings.js";
import {
  listOperatorApprovalTemplates,
  renderOperatorApproval,
} from "../../services/operator-approval-template.js";

// Preserve the retired setting for existing installations.
const historicalTemplateKey = "notifications.operatorCampaign.templateId";

const bulkGetSchema = z.object({
  keys: z.array(z.string().min(1)),
});

const putSettingSchema = z.object({
  key: z.string().min(1),
  value: z.string(),
});

const deleteSettingSchema = z.object({
  key: z.string().min(1),
});

export const settingsRoutes = new Hono<{ Variables: AuthVariables }>();

// App settings are owner/admin-only; moderators must not read or mutate them.
settingsRoutes.use("/settings/*", requireAdmin);

// POST /api/admin/settings/bulk - get multiple settings at once
settingsRoutes.post("/settings/bulk", async (c) => {
  const body = bulkGetSchema.safeParse(await c.req.json());
  if (!body.success) return fail(c, 400, "Invalid request body");
  const result = await getSettings(body.data.keys);
  return ok(c, result);
});

settingsRoutes.get("/settings/operator-approval-templates", async (c) => {
  return ok(c, await listOperatorApprovalTemplates());
});

// PUT /api/admin/settings - upsert a setting
settingsRoutes.put("/settings", async (c) => {
  const body = putSettingSchema.safeParse(await c.req.json());
  if (!body.success) return fail(c, 400, "Invalid request body");
  if (body.data.key === historicalTemplateKey)
    return fail(
      c,
      403,
      "This historical template setting is read-only",
      "CAMPAIGN_SETTING_PROTECTED",
    );
  if (body.data.key === SETTINGS_KEYS.OPERATOR_APPROVAL_TEMPLATE_ID && body.data.value) {
    const preview = await renderOperatorApproval(body.data.value);
    if (!preview)
      return fail(
        c,
        400,
        "Invalid shop approval email template",
        "INVALID_OPERATOR_APPROVAL_TEMPLATE",
      );
  }
  await putSetting(body.data.key, body.data.value);
  return ok(c, { key: body.data.key, value: body.data.value });
});

// DELETE /api/admin/settings - delete a setting
settingsRoutes.delete("/settings", async (c) => {
  const body = deleteSettingSchema.safeParse(await c.req.json());
  if (!body.success) return fail(c, 400, "Invalid request body");
  if (body.data.key === historicalTemplateKey)
    return fail(
      c,
      403,
      "This historical template setting is read-only",
      "CAMPAIGN_SETTING_PROTECTED",
    );
  await deleteSetting(body.data.key);
  return ok(c, { message: "Setting deleted" });
});
