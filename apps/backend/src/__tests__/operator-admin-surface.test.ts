import { Hono } from "hono";
import { expect, it, vi } from "vitest";

import type { AuthVariables } from "../middleware/auth.js";
import { adminRoutes } from "../routes/admin/routes.js";
import { settingsRoutes } from "../routes/admin/settings.js";

vi.mock("../db/client.js", () => ({ db: {}, client: {} }));
vi.mock("../services/email.js", () => ({}));

it("retains individual operator notifications without a bulk recipient or dispatch API", () => {
  const routes = adminRoutes.routes.map(({ method, path }) => method + " " + path);
  expect(routes).toContainEqual(expect.stringMatching(/^POST .*\/notify$/));
  expect(routes.filter((entry) => entry.includes("/operator-campaign"))).toEqual([]);
});

it.each(["PUT", "DELETE"])(
  "protects the historical template setting against %s",
  async (method) => {
    const app = new Hono<{ Variables: AuthVariables }>()
      .use("*", async (c, next) => {
        c.set("role", "owner");
        await next();
      })
      .route("/", settingsRoutes);
    const response = await app.request("/settings", {
      method,
      body: JSON.stringify({ key: "notifications.operatorCampaign.templateId", value: "19" }),
    });
    expect(response.status).toBe(403);
    expect((await response.json()).error.message).not.toContain("campaign dialog");
  },
);
