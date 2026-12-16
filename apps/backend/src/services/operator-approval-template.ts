import type { OperatorApprovalChoice, OperatorApprovalIssue } from "@lmaa/shared";

import { db } from "../db/client.js";
import { getOperatorTemplate } from "../db/operator-template-keys.js";
import type { EmailTemplate } from "../db/schema.js";
import { getEmailTemplateById, listEmailTemplates } from "../repositories/email-templates.js";
import { renderEmailTemplate } from "./email-renderer.js";
import { edit } from "./operator-templates.js";

export async function renderDefaultApproval(
  template: EmailTemplate,
  variables: Record<string, string>,
) {
  const rendered = await renderEmailTemplate(template, variables);
  return hasEditorLink(rendered.html, variables.editorUrl)
    ? rendered
    : renderEmailTemplate(template, variables, edit);
}

const sample = {
  shopName: "Example",
  shopPageUrl: "https://example.invalid/shop/demo",
  editorUrl: "https://example.invalid/edit-shop/42",
};

export function hasEditorLink(html: string, url: string) {
  const anchors = html
    .replaceAll(/<!--[\s\S]*?-->/g, "")
    .matchAll(/<a\b[^>]*\shref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi);
  for (const [, href, label] of anchors) {
    if (href !== url) continue;
    const text = label.replaceAll(/<[^>]*>|&(?:#\d+|#x[\da-f]+|\w+);/gi, "");
    if (/[^\s\p{Cf}]/u.test(text)) return true;
  }
  return false;
}

// The dashboard list, settings writes and delivery share the same rendered check.
export async function inspectTemplate(
  template: EmailTemplate,
  variables: Record<string, string> = sample,
) {
  const issues: OperatorApprovalIssue[] = [];
  const content = [template.headerText, template.bodyText, template.footerText].join("\n");
  const rendered = content.includes("]({{editorUrl}})")
    ? await renderEmailTemplate(template, variables)
    : null;
  if (!content.includes("{{editorUrl}}")) issues.push({ code: "missing_link" });
  else if (!rendered || !hasEditorLink(rendered.html, variables.editorUrl))
    issues.push({ code: "invalid_link" });

  for (const field of ["subject", "headerText", "bodyText", "footerText"] as const) {
    const text = template[field] ?? "";
    const unsupported = new Set<string>();
    let malformed = false;
    // Match the renderer's complete tokens first. A stray opening delimiter
    // consumes only itself so subsequent placeholders are still checked.
    for (const [token, name] of text.matchAll(/\{\{(\w+)\}\}|\{\{/g)) {
      if (!name) malformed = true;
      else if (!Object.hasOwn(sample, name)) unsupported.add(token);
    }
    if (malformed) issues.push({ code: "placeholder_syntax", field });
    if (unsupported.size)
      issues.push({ code: "unsupported_placeholders", field, placeholders: [...unsupported] });
  }
  return { issues, rendered: issues.length ? null : rendered };
}

export async function listOperatorApprovalTemplates() {
  const choices: OperatorApprovalChoice[] = [];
  const [standard, templates] = await Promise.all([
    getOperatorTemplate(db, "approval"),
    listEmailTemplates(),
  ]);
  for (const template of templates) {
    const { id, name, isSystemTemplate } = template;
    // The bound template receives a separate editor link when needed, even if pinned by ID.
    const isDefault = id === standard?.id;
    const issues = isDefault ? [] : (await inspectTemplate(template, sample)).issues;
    choices.push({ id, name, isSystemTemplate, isDefault, issues });
  }
  return choices;
}

export async function renderOperatorApproval(
  value: string,
  variables: Record<string, string> = sample,
) {
  if (!/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2147483647) return null;
  const template = await getEmailTemplateById(Number(value));
  if (!template) return null;
  const { rendered, issues } = await inspectTemplate(template, variables);
  if (
    rendered ||
    issues.some((issue) => issue.code !== "missing_link" && issue.code !== "invalid_link")
  )
    return rendered;
  const standard = await getOperatorTemplate(db, "approval");
  return standard && standard.id === template.id
    ? renderDefaultApproval(template, variables)
    : null;
}
