// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { AuthProvider, useAuth } from "@/features/auth/AuthContext.tsx";
import { api } from "@/lib/api.ts";

import { useAdminShop, useAdminShops, useSetShopOgImage } from "./useAdminShops.ts";

vi.mock("@/lib/api.ts", () => ({ api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function session(id: number, role: string) {
  const client = new QueryClient();
  let user = { id, role };
  let image = "before";
  vi.mocked(api.get).mockImplementation(async (path) => {
    if (path === "/admin/me") return user;
    const shop = {
      id: 5,
      name: String(user.id),
      ogImage: image,
      ...(user.role === "moderator"
        ? {}
        : {
            latestBounce: { type: "hard", reason: "Rejected", occurredAt: "2026-12-17T09:00:00Z" },
          }),
    };
    return path === "/admin/shops" ? [shop] : shop;
  });
  vi.mocked(api.patch).mockImplementation(async () => {
    image = "after";
    return { ogImage: image };
  });
  vi.mocked(api.post).mockResolvedValue({});
  client.setQueryData(["auth", "me"], user);
  const view = renderHook(
    () => ({
      auth: useAuth(),
      list: useAdminShops(),
      detail: useAdminShop(5),
      edit: useSetShopOgImage(5),
    }),
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>
          <AuthProvider>{children}</AuthProvider>
        </QueryClientProvider>
      ),
    },
  );
  return {
    ...view,
    client,
    change(next: typeof user) {
      user = next;
      client.setQueryData(["auth", "me"], user);
    },
  };
}

it.each([
  [1, "moderator", "admin"],
  [1, "admin", "moderator"],
  [2, "admin", "admin"],
] as const)(
  "isolates fresh list and detail data for user %i switching from %s to %s",
  async (id, before, role) => {
    const { result, change } = session(1, before);
    await waitFor(() => {
      expect(result.current.list.data?.[0].name).toBe("1");
      expect(result.current.detail.data?.name).toBe("1");
    });
    change({ id, role });
    await waitFor(() => expect(result.current.auth.user).toEqual({ id, role }));
    await waitFor(() => {
      for (const shop of [result.current.list.data?.[0], result.current.detail.data]) {
        expect(shop?.name).toBe(String(id));
        expect(shop?.latestBounce?.reason).toBe(role === "moderator" ? undefined : "Rejected");
      }
    });
    await act(async () => {
      await result.current.edit.mutateAsync("after");
    });
    await waitFor(() => {
      expect(result.current.list.data?.[0].ogImage).toBe("after");
      expect(result.current.detail.data?.ogImage).toBe("after");
    });
  },
);

it("removes admin list and detail records on logout", async () => {
  const { result, client } = session(1, "admin");
  await waitFor(() => expect(result.current.detail.data?.latestBounce).toBeTruthy());
  await act(async () => {
    await result.current.auth.logout();
  });
  for (const key of ["shops-admin", "shop"]) {
    expect(client.getQueriesData({ queryKey: [key] }).filter(([, data]) => data)).toEqual([]);
  }
});
