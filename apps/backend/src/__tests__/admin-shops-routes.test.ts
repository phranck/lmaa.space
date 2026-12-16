import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../config/env.js", () => ({
  env: { NODE_ENV: "development", LOG_LEVEL: "silent" },
}));

const serviceMocks = vi.hoisted(() => ({
  acceptShopReview: vi.fn(),
  changeManagedAdminShopVisibility: vi.fn(),
  createManagedAdminShop: vi.fn(),
  deleteManagedAdminShop: vi.fn(),
  previewAdminShopImage: vi.fn(),
  refetchAdminShopImage: vi.fn(),
  setManagedAdminShopOgImage: vi.fn(),
  stageShopReviewData: vi.fn(),
  updateManagedAdminShop: vi.fn(),
  updateManagedAdminShopDeleteReason: vi.fn(),
}));

const repoMocks = vi.hoisted(() => ({
  getAdminShopById: vi.fn(),
  getShopVisibilityCounts: vi.fn(),
  listAdminShops: vi.fn(),
}));

vi.mock("../services/admin-shops.js", () => serviceMocks);
vi.mock("../repositories/admin-shops.js", () => repoMocks);
vi.mock("../middleware/auth.js", () => ({
  requireAdmin: vi.fn((_c: unknown, next: () => Promise<void>) => next()),
}));

import { HttpError } from "../lib/http.js";
import { shopsRoutes } from "../routes/admin/shops.js";

describe("shopsRoutes", () => {
  const app = new Hono();
  app.route("/", shopsRoutes);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("GET /shops", () => {
    it("returns all shops", async () => {
      repoMocks.listAdminShops.mockResolvedValue([{ id: 1, name: "Shop" }]);

      const res = await app.request("/shops");

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ data: [{ id: 1, name: "Shop" }] });
    });

    it("filters by visibility", async () => {
      repoMocks.listAdminShops.mockResolvedValue([]);

      const res = await app.request("/shops?visibility=public");

      expect(res.status).toBe(200);
      expect(repoMocks.listAdminShops).toHaveBeenCalledWith("public");
    });
  });

  describe("GET /shops/counts", () => {
    it("returns visibility counts", async () => {
      repoMocks.getShopVisibilityCounts.mockResolvedValue({ public: 10, onhold: 2 });

      const res = await app.request("/shops/counts");

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ data: { public: 10, onhold: 2 } });
    });
  });

  describe("GET /shops/:id", () => {
    it("returns shop by id", async () => {
      repoMocks.getAdminShopById.mockResolvedValue({ id: 1, name: "Shop" });

      const res = await app.request("/shops/1");

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ data: { id: 1, name: "Shop" } });
    });

    it("returns 400 for invalid id", async () => {
      const res = await app.request("/shops/abc");
      expect(res.status).toBe(400);
    });

    it("returns 404 when not found", async () => {
      repoMocks.getAdminShopById.mockResolvedValue(null);

      const res = await app.request("/shops/99");

      expect(res.status).toBe(404);
    });
  });

  describe("POST /shops/:id/refetch-image", () => {
    it("refetches and returns new OG image", async () => {
      serviceMocks.refetchAdminShopImage.mockResolvedValue({
        ok: true,
        ogImage: "https://cdn.example.com/og.png",
      });

      const res = await app.request("/shops/1/refetch-image", { method: "POST" });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ data: { ogImage: "https://cdn.example.com/og.png" } });
    });

    it("returns 404 when shop not found", async () => {
      serviceMocks.refetchAdminShopImage.mockResolvedValue({ ok: false, reason: "not_found" });

      const res = await app.request("/shops/99/refetch-image", { method: "POST" });

      expect(res.status).toBe(404);
    });
  });

  it.each(["PATCH", "PUT"])(
    "rejects unversioned contact writes and exposes %s conflicts",
    async (method) => {
      const save = (body: unknown) =>
        app.request("/shops/1", {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      expect((await save({ contactEmail: "old@example.test" })).status).toBe(400);
      expect(serviceMocks.updateManagedAdminShop).not.toHaveBeenCalled();
      const expectedUpdatedAt = "2026-01-01T12:00:00.000Z";
      serviceMocks.updateManagedAdminShop.mockRejectedValueOnce(
        new HttpError(409, "Reload the shop", "SHOP_STALE"),
      );
      const conflict = await save({ expectedUpdatedAt, contactEmail: "" });
      expect(serviceMocks.updateManagedAdminShop).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ expectedUpdatedAt, contactEmail: "" }),
      );
      expect(conflict.status).toBe(409);
      expect(await conflict.json()).toEqual({
        error: { code: "SHOP_STALE", message: "Reload the shop", errorId: expect.any(String) },
      });
    },
  );

  describe("PATCH /shops/:id (logoBackgroundColor validation)", () => {
    it("rejects invalid hex string on shop update", async () => {
      const res = await app.request("/shops/1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logoBackgroundColor: "red" }),
      });
      expect(res.status).toBe(400);
      expect(serviceMocks.updateManagedAdminShop).not.toHaveBeenCalled();
    });

    it("accepts null logoBackgroundColor on shop update", async () => {
      serviceMocks.updateManagedAdminShop.mockResolvedValue({
        ok: true,
        shop: { id: 1, name: "Shop" },
      });

      const res = await app.request("/shops/1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logoBackgroundColor: null }),
      });
      expect(res.status).toBe(200);
    });

    it("accepts a valid 6-digit hex on shop update", async () => {
      serviceMocks.updateManagedAdminShop.mockResolvedValue({
        ok: true,
        shop: { id: 1, name: "Shop" },
      });

      const res = await app.request("/shops/1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logoBackgroundColor: "#ABCDEF" }),
      });
      expect(res.status).toBe(200);
    });

    it("accepts a valid 8-digit hex with alpha on shop update", async () => {
      serviceMocks.updateManagedAdminShop.mockResolvedValue({
        ok: true,
        shop: { id: 1, name: "Shop" },
      });

      const res = await app.request("/shops/1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logoBackgroundColor: "#ABCDEF80" }),
      });
      expect(res.status).toBe(200);
    });

    it("rejects a 7-digit hex on shop update", async () => {
      const res = await app.request("/shops/1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logoBackgroundColor: "#ABCDEF1" }),
      });
      expect(res.status).toBe(400);
      expect(serviceMocks.updateManagedAdminShop).not.toHaveBeenCalled();
    });
  });

  describe("POST /shops/:id/accept-review", () => {
    it("accepts review and returns shop", async () => {
      serviceMocks.acceptShopReview.mockResolvedValue({
        ok: true,
        shop: { id: 1, name: "Updated" },
      });

      const res = await app.request("/shops/1/accept-review", { method: "POST" });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ data: { id: 1, name: "Updated" } });
    });

    it("returns 400 when no review data", async () => {
      serviceMocks.acceptShopReview.mockResolvedValue({ ok: false, reason: "no_review_data" });

      const res = await app.request("/shops/1/accept-review", { method: "POST" });

      expect(res.status).toBe(400);
    });

    it("returns 404 when shop not found", async () => {
      serviceMocks.acceptShopReview.mockResolvedValue({ ok: false, reason: "not_found" });

      const res = await app.request("/shops/99/accept-review", { method: "POST" });

      expect(res.status).toBe(404);
    });
  });
});
