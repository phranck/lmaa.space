// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { api } from "@/lib/api.ts";

import { useShopEditorController } from "./useShopEditorController.ts";

vi.mock("@/lib/api.ts", () => ({ api: { get: vi.fn(), patch: vi.fn() } }));
vi.mock("@/context/I18nContext.tsx", () => ({
  useI18n: () => ({
    locale: "de",
    messages: { common: {}, shops: { editCard: {} }, submissions: {} },
  }),
}));
const auth = vi.hoisted(() => ({ user: { id: 7, role: "moderator" } }));
vi.mock("@/features/auth/AuthContext.tsx", () => ({ useAuth: () => auth }));
vi.mock("@/features/content/hooks/useAdminCategories.ts", () => ({
  useAdminCategories: () => ({ data: [] }),
}));
vi.mock("@/features/overview/hooks/useSubmissions.ts", () => ({
  useEditSubmission: () => ({ isError: false }),
}));
vi.mock("@/components/ui/SaveNotification.tsx", () => ({
  useSaveNotification: () => ({ show: vi.fn() }),
}));
vi.mock("@/lib/hooks/usePersistedTextareaHeight.ts", () => ({
  usePersistedTextareaHeight: vi.fn(),
}));
vi.mock("../shop-form-i18n.ts", () => ({ getShopEditFormI18n: () => ({}) }));
afterEach(() => {
  cleanup();
  auth.user.role = "moderator";
  vi.clearAllMocks();
});

it("keeps the original version on refetch, retains the draft and exposes one conflict message", async () => {
  const client = new QueryClient();
  const shop = {
    id: 1,
    name: "Store",
    url: "https://shop.example.test",
    categories: [],
    contactEmail: "old@example.test",
    updatedAt: "2026-01-01T12:00:00.000Z",
  };
  client.setQueryData(["shop", 1, auth.user.id, auth.user.role], shop);
  const { result } = renderHook(() => useShopEditorController({ shopId: 1 }), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  act(() => result.current.setForm({ ...result.current.form, shipping: "Draft" }));
  const fresh = {
    ...shop,
    contactEmail: "new@example.test",
    updatedAt: "2026-01-01T13:00:00.000Z",
  };
  client.setQueryData(["shop", 1, auth.user.id, auth.user.role], fresh);
  await waitFor(() => expect(result.current.activeShop?.contactEmail).toBe(fresh.contactEmail));
  const conflict = Object.assign(new Error("Please reload"), { code: "SHOP_STALE", status: 409 });
  vi.mocked(api.patch).mockRejectedValueOnce(conflict);
  await act(async () => {
    await result.current.handleSaveSafely();
  });
  expect(api.patch).toHaveBeenCalledWith(
    "/admin/shops/1",
    expect.objectContaining({
      expectedUpdatedAt: shop.updatedAt,
      contactEmail: shop.contactEmail,
      shipping: "Draft",
    }),
  );
  expect(result.current.form.shipping).toBe("Draft");
  expect(result.current.saveErrorMessage).toBe("Please reload");
  await waitFor(() => expect(result.current.error).toBe(conflict));
  expect(result.current.isError).toBe(false);
});

it("advances the draft version after its own successful save", async () => {
  const client = new QueryClient();
  const shop = {
    id: 1,
    name: "Store",
    url: "https://shop.example.test",
    categories: [],
    updatedAt: "2026-01-01T12:00:00.000Z",
  };
  client.setQueryData(["shop", 1, auth.user.id, auth.user.role], shop);
  const saved = { ...shop, updatedAt: "2026-01-01T13:00:00.000Z" };
  vi.mocked(api.get).mockResolvedValue(saved);
  vi.mocked(api.patch).mockResolvedValue(saved);
  const { result } = renderHook(() => useShopEditorController({ shopId: 1 }), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  for (const version of [shop.updatedAt, saved.updatedAt]) {
    await act(async () => {
      await result.current.handleSaveSafely();
    });
    expect(api.patch).toHaveBeenLastCalledWith(
      "/admin/shops/1",
      expect.objectContaining({ expectedUpdatedAt: version }),
    );
  }
});

it.each([null, "https://original.test/og.jpg"])(
  "uses the original OG value %s while setting and removing a logo",
  async (originalImage) => {
    auth.user.role = "admin";
    const client = new QueryClient();
    const shop = {
      id: 1,
      name: "Store",
      url: "https://shop.example.test",
      categories: [],
      updatedAt: "2026-01-01T12:00:00.000Z",
      ogImage: "https://frontend.test/api/v1/shop-logos/1/hash.webp",
    };
    client.setQueryData(["shop", 1, auth.user.id, auth.user.role], shop);
    const profile = { originalImage, logo: "data:image/webp;base64,fixture" };
    vi.mocked(api.get).mockResolvedValue(profile);
    vi.mocked(api.patch).mockResolvedValue(shop);
    const { result } = renderHook(
      () => useShopEditorController({ shopId: 1, initialOgImage: shop.ogImage }),
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    );
    act(() => result.current.setForm({ ...result.current.form, shipping: "draft" }));
    await waitFor(() => expect(result.current.operator.profile.isSuccess).toBe(true));
    expect(result.current.ogImageInput).toBe(originalImage ?? "");
    expect(result.current.displayImage).toBe(profile.logo);
    client.setQueryData(["operator-profile", 1], { originalImage, logo: null });
    await waitFor(() => expect(result.current.displayImage).toBe(originalImage));
    expect(result.current.ogImageInput).toBe(originalImage ?? "");
    vi.mocked(api.get).mockResolvedValue(shop);
    await act(async () => {
      await result.current.handleSave();
    });
    expect(api.patch).toHaveBeenCalledExactlyOnceWith(
      "/admin/shops/1",
      expect.objectContaining({ shipping: "draft", expectedUpdatedAt: shop.updatedAt }),
    );
  },
);

it("uses persisted shop values and notes even if an old response contains staged edits", () => {
  const client = new QueryClient();
  const shop = {
    id: 1,
    name: "Published",
    url: "https://shop.example.test",
    categories: [],
    shopCheckNotes: { focus: ["Original"] },
    needsReview: true,
    reviewData: { name: "Staged", notes: { focus: ["Unpublished"] } },
  };
  client.setQueryData(["shop", 1, auth.user.id, auth.user.role], shop);
  const { result } = renderHook(() => useShopEditorController({ shopId: 1 }), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  expect(result.current.form.name).toBe(shop.name);
  expect(result.current.form.shopCheckNotes).toEqual(shop.shopCheckNotes);
});
