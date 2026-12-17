import assert from "node:assert/strict";

import { drizzle } from "drizzle-orm/pg-proxy";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { reviewAdminSubmission } from "../services/admin-submissions.js";
import { inviteOperator } from "../services/operator-mail.js";

const submission = { id: 8, submitterEmail: "fan@shop.test", ogImage: "https://shop.test/logo" };
const input = { id: submission.id, status: "approved", adminId: null } as const;
const provider = vi.hoisted(() => vi.fn());
const error = vi.hoisted(() => vi.fn());

vi.mock("../config/env.js", () => ({
  env: { NODE_ENV: "production", FRONTEND_URL: "https://frontend.test" },
}));
vi.mock("../lib/logger.js", () => ({ logger: { error } }));
vi.mock("../repositories/admin-submissions.js", () => ({
  reviewSubmission: async () => ({ submission, newShop: { id: 42, slug: "demo" } }),
}));
vi.mock("../repositories/admin-shops.js", () => ({}));
vi.mock("../repositories/email-templates.js", () => ({}));
vi.mock("../services/background-errors.js", () => ({}));
vi.mock("../services/dispatch-template-assignments.js", () => ({}));
vi.mock("../services/preview-images.js", () => ({}));
vi.mock("../services/email.js", () => ({ sendMail: provider }));
vi.mock("../services/email-renderer.js", () => ({
  renderEmailTemplate: async (_template: unknown, values: { editorUrl: string }) => ({
    html: values.editorUrl,
  }),
}));
vi.mock("../db/client.js", () => ({
  get db() {
    return fixture;
  },
}));

let contact: string | null;
let state: string;
let sent: boolean;
const history: unknown[][] = [];
const proxy = drizzle(async (sql, params) => {
  if (sql.includes('from "shops"')) {
    assert.deepEqual(params, [42, "public", true]);
    assert.match(sql, /for update/);
    return { rows: [[42, "Demo", contact, "demo", "https://shop.test"]] };
  }
  if (sql.includes('from "app_settings"')) return { rows: [] };
  if (sql.includes('from "email_templates"')) return { rows: [[1]] };
  if (sql.startsWith('insert into "operator_profiles"')) return { rows: [] };
  if (sql.startsWith('update "operator_profiles"')) {
    if (sql.includes("returning")) {
      if (sent || !params.slice(4).includes(state)) return { rows: [] };
      state = params[0];
      return { rows: [[42]] };
    }
    [sent, state] = params;
  } else if (sql.startsWith('insert into "operator_mail"')) {
    assert.equal(params[2], "sending");
    assert.match(params[4], /^[a-f0-9]{64}$/);
    return { rows: [[history.push(params.slice(0, 3))]] };
  } else if (sql.startsWith('update "operator_mail"')) {
    assert.deepEqual(params.slice(1), [42, 1, "sending"]);
    history[0][2] = params[0];
  } else throw new Error("Unexpected invitation query");
  return { rows: [] };
});
const fixture = Object.assign(proxy, {
  transaction: (run: (tx: typeof proxy) => Promise<unknown>) => run(proxy),
});

beforeEach(() => {
  vi.stubEnv("OPERATOR_EMAIL_ENABLED", "true");
  vi.resetAllMocks();
  contact = "owner@shop.test";
  state = "pending";
  sent = false;
  history.length = 0;
});
afterEach(() => {
  vi.unstubAllEnvs();
  assert.equal(error.mock.calls.length, 0);
});

it.each([null, "invalid"])(
  "never uses the submitter when the stored contact is %j",
  async (value) => {
    contact = value;
    await expect(reviewAdminSubmission(input)).resolves.toEqual({ ok: true, submission });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(provider).not.toHaveBeenCalled();
    expect(history).toEqual([]);
    expect(state).toBe("pending");
    expect(sent).toBe(false);
  },
);

it("preserves automatic approval on provider refusal without marking sent", async () => {
  provider.mockResolvedValue(false);
  await expect(reviewAdminSubmission(input)).resolves.toEqual({ ok: true, submission });
  await vi.waitFor(() => expect(state).toBe("failed"));
  expect(sent).toBe(false);
  expect(history).toEqual([[42, "approval", "failed"]]);
  expect(provider).toHaveBeenCalledExactlyOnceWith(
    contact,
    expect.any(String),
    "https://frontend.test/edit-shop/42",
    expect.objectContaining({ errorSource: "operator-approval" }),
  );
});

it("reserves once across manual approval, campaign overlap and republication", async () => {
  provider.mockResolvedValue(true);
  await reviewAdminSubmission({ ...input, adminId: 7 });
  await inviteOperator(42, "invitation", false, { at: null });
  await vi.waitFor(() => expect(sent).toBe(true));
  await inviteOperator(42);
  expect(history).toEqual([[42, "approval", "accepted"]]);
  expect(provider).toHaveBeenCalledTimes(1);
});
