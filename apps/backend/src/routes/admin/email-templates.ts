import { strToU8, zipSync } from "fflate";
import { Hono, type Context } from "hono";

import {
  emailTemplateCreateSchema,
  emailTemplateImportSchema,
  emailTemplatePreviewSchema,
  emailTemplateUpdateSchema,
} from "@lmaa/contracts";

import { fail, ok } from "../../lib/http.js";
import { parseId } from "../../lib/validate.js";
import { type AuthVariables, requireAdmin } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate-request.js";
import { getAdminProfileById } from "../../repositories/admin-auth.js";
import { getEmailTemplateById } from "../../repositories/email-templates.js";
import {
  renderEmailPreview,
  renderEmailTemplate,
  sampleVariablesForTemplate,
} from "../../services/email-renderer.js";
import {
  createManagedEmailTemplate,
  deleteManagedEmailTemplate,
  getManagedEmailTemplateById,
  getManagedEmailTemplates,
  importManagedEmailTemplate,
  updateManagedEmailTemplate,
} from "../../services/email-templates.js";
import { sendMail } from "../../services/email.js";

function protectedTemplate(c: Context) {
  return fail(
    c,
    409,
    "This template is required for shop operator email. Edit its content in the template editor.",
    "OPERATOR_TEMPLATE_PROTECTED",
  );
}

/**
 * Admin email template CRUD routes.
 */
export const emailTemplateRoutes = new Hono<{ Variables: AuthVariables }>();

emailTemplateRoutes.use("/email-templates/*", requireAdmin);

// GET /api/admin/email-templates — list all
emailTemplateRoutes.get("/email-templates", async (c) => {
  const templates = await getManagedEmailTemplates();
  return ok(c, templates);
});

// GET /api/admin/email-templates/export — download all as ZIP
emailTemplateRoutes.get("/email-templates/export", async (c) => {
  const templates = await getManagedEmailTemplates();
  const exportedAt = new Date().toISOString();

  const files: Record<string, Uint8Array> = {};
  for (const {
    id: _id,
    createdAt: _c,
    updatedAt: _u,
    systemLocked: _locked,
    ...fields
  } of templates) {
    const json = JSON.stringify({ version: 1, exportedAt, ...fields }, null, 2);
    files[`${fields.name}.json`] = strToU8(json);
  }

  const zip = zipSync(files);

  return c.body(zip.buffer as ArrayBuffer, 200, {
    "Content-Type": "application/zip",
    "Content-Disposition": 'attachment; filename="email-templates.zip"',
  });
});

// GET /api/admin/email-templates/:id — get one
emailTemplateRoutes.get("/email-templates/:id", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return fail(c, 400, "Invalid ID");
  const result = await getManagedEmailTemplateById(id);
  if (!result.ok) return fail(c, 404, "Email template not found");
  return ok(c, result.data);
});

// POST /api/admin/email-templates — create
emailTemplateRoutes.post(
  "/email-templates",
  validate("json", emailTemplateCreateSchema),
  async (c) => {
    const payload = c.req.valid("json");
    const safePayload = c.get("isOwner") ? payload : { ...payload, isSystemTemplate: undefined };
    const result = await createManagedEmailTemplate(safePayload);
    if (!result.ok) {
      if (result.reason === "name_taken") return fail(c, 409, "Template name already exists");
      return fail(c, 500, "Unexpected error");
    }
    return ok(c, result.data, 201);
  },
);

// PUT /api/admin/email-templates/:id — update
emailTemplateRoutes.put(
  "/email-templates/:id",
  validate("json", emailTemplateUpdateSchema),
  async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) return fail(c, 400, "Invalid ID");
    const payload = c.req.valid("json");
    const safePayload = c.get("isOwner") ? payload : { ...payload, isSystemTemplate: undefined };
    const result = await updateManagedEmailTemplate(id, safePayload);
    if (!result.ok && result.reason === "bound") return protectedTemplate(c);
    if (!result.ok) return fail(c, 404, "Email template not found");
    return ok(c, result.data);
  },
);

// POST /api/admin/email-templates/preview — render preview HTML
emailTemplateRoutes.post(
  "/email-templates/preview",
  validate("json", emailTemplatePreviewSchema),
  (c) => {
    const { colorScheme, ...fields } = c.req.valid("json");
    const html = renderEmailPreview(fields, colorScheme);
    return ok(c, { html });
  },
);

// POST /api/admin/email-templates/import — import single template (create or overwrite)
emailTemplateRoutes.post(
  "/email-templates/import",
  validate("json", emailTemplateImportSchema),
  async (c) => {
    const { overwrite, ...data } = c.req.valid("json");
    // Only an owner may flag a template as a system template — strip it for others,
    // matching the create/update handlers (the import path must not be a bypass).
    const safeData = c.get("isOwner") ? data : { ...data, isSystemTemplate: undefined };
    const result = await importManagedEmailTemplate(safeData, overwrite);
    if (!result.ok && result.reason === "bound") return protectedTemplate(c);
    if (!result.ok) return fail(c, 409, "Template name already exists");
    return ok(c, result.data, 201);
  },
);

// POST /api/admin/email-templates/:id/send-test — send the template to the current admin
emailTemplateRoutes.post("/email-templates/:id/send-test", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return fail(c, 400, "Invalid ID");

  const template = await getEmailTemplateById(id);
  if (!template) return fail(c, 404, "Email template not found");

  const admin = await getAdminProfileById(c.get("adminId"));
  if (!admin?.email) return fail(c, 400, "No email address on file for the current user");

  const rendered = await renderEmailTemplate(template, sampleVariablesForTemplate(template));
  const sent = await sendMail(admin.email, rendered.subject, rendered.html, {
    errorSource: "test-email",
  });
  if (!sent) return fail(c, 502, "The email provider rejected the test message");

  return ok(c, { sentTo: admin.email });
});

// DELETE /api/admin/email-templates/:id — delete
emailTemplateRoutes.delete("/email-templates/:id", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return fail(c, 400, "Invalid ID");
  const result = await deleteManagedEmailTemplate(id);
  if (!result.ok && result.reason === "bound") return protectedTemplate(c);
  if (!result.ok) return fail(c, 404, "Email template not found");
  return ok(c, { deleted: true });
});
