import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type {
  AdminShopDetail,
  AdminUser,
  ShopBounceFilter,
  AdminShopListItem,
  Shop,
  ShopMutableVisibility,
  ShopReminder,
  ShopVisibility,
} from "@lmaa/shared";
import type { ShopEditFormValue } from "@lmaa/ui/shop-edit-form";

import { useAuth } from "@/features/auth/AuthContext.tsx";
import { api } from "@/lib/api.ts";
import { toHeadquartersPayload } from "@/lib/form-payload-builders.ts";

import { profileKey } from "./useShopOperator.ts";

/**
 * Re-exported form value type used by shop editor views.
 */
export type { ShopEditFormValue };

/**
 * Loads admin shop summaries, optionally filtered by visibility.
 *
 * @param visibility - Optional visibility filter.
 * @param bounce - Latest invitation bounce filter.
 * @returns React Query result with shop rows.
 */
export function useAdminShops(visibility?: ShopVisibility, bounce: ShopBounceFilter = "all") {
  const { user } = useAuth();
  const params = new URLSearchParams();
  if (visibility) params.set("visibility", visibility);
  if (bounce !== "all") params.set("bounce", bounce);
  return useQuery({
    queryKey: ["shops-admin", visibility, bounce, user?.id, user?.role],
    enabled: !!user,
    queryFn: () => api.get<AdminShopListItem[]>(`/admin/shops${params.size ? `?${params}` : ""}`),
    staleTime: 60 * 1000,
  });
}

type ShopVisibilityCounts = Record<ShopVisibility | "all", number>;

/**
 * Loads shop counts grouped by visibility.
 *
 * @returns React Query result with counts per visibility.
 */
export function useShopVisibilityCounts() {
  return useQuery({
    queryKey: ["shops-admin", "counts"],
    queryFn: () => api.get<ShopVisibilityCounts>("/admin/shops/counts"),
    staleTime: 60 * 1000,
  });
}

/**
 * Updates visibility (`public`/`onhold`/`rejected`) for one shop.
 *
 * @returns React Query mutation for visibility updates.
 */
export function useSetShopVisibility() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      visibility,
      rejectionToken,
      rejectionAdminNote,
      rejectionLongText,
    }: {
      id: number;
      visibility: ShopMutableVisibility;
      rejectionToken?: string;
      rejectionAdminNote?: string | null;
      rejectionLongText?: string | null;
    }) =>
      api.patch(`/admin/shops/${id}/visibility`, {
        visibility,
        rejectionToken,
        rejectionAdminNote,
        rejectionLongText,
      }),
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: ["shops-admin"] });
      qc.invalidateQueries({ queryKey: ["shop", variables.id] });
    },
  });
}

function getAdminShopQueryKey(id: number | null, user: AdminUser | null) {
  return ["shop", id, user?.id, user?.role] as const;
}

function getAdminShopQueryFn(id: number) {
  return () => api.get<AdminShopDetail>(`/admin/shops/${id}`);
}

/**
 * Loads one shop detail for edit mode.
 *
 * @param id - Shop id or `null` to disable fetching.
 * @returns React Query result with shop detail.
 */
export function useAdminShop(id: number | null) {
  const { user } = useAuth();
  return useQuery({
    queryKey: getAdminShopQueryKey(id, user),
    queryFn: !user || id === null ? skipToken : getAdminShopQueryFn(id),
    staleTime: 60 * 1000,
  });
}

/**
 * Creates or updates a shop depending on presence of `editId`.
 *
 * @param editId - Existing shop id or `null` for create mode.
 * @returns React Query mutation for save operations.
 */
export function useSaveShop(editId: number | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      formData,
      expectedUpdatedAt,
    }: {
      formData: ShopEditFormValue;
      expectedUpdatedAt: string | undefined;
    }) =>
      editId
        ? api.patch<Shop>(`/admin/shops/${editId}`, {
            ...formData,
            headquarters: toHeadquartersPayload(formData),
            expectedUpdatedAt,
          })
        : api.post<Shop>("/admin/shops", {
            ...formData,
            headquarters: toHeadquartersPayload(formData),
          }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["shops-admin"] });
      if (editId) qc.invalidateQueries({ queryKey: ["shop", editId] });
    },
  });
}

/**
 * Deletes or soft-deletes a shop with optional reason metadata.
 *
 * @returns React Query mutation.
 */
export function useDeleteShop(shopId: number) {
  const qc = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: (
      input: { wasReported: boolean } & (
        | { mode: "mark_deleted"; reason: string }
        | { mode: "delete"; notes?: string; publicReason?: string }
      ),
    ) => api.delete(`/admin/shops/${shopId}`, input),
    onSuccess: (_, input) => {
      for (const key of ["shops-admin", "dead-link-reports", "shop-concern-reports"])
        void qc.invalidateQueries({ queryKey: [key] });
      if (input.mode === "delete") {
        void qc.invalidateQueries({ queryKey: ["shop-history"] });
        qc.removeQueries({ queryKey: ["operator-history", shopId] });
      }
      qc.removeQueries({ queryKey: ["shop", shopId] });
    },
  });
}

/**
 * Requests a preview OG image URL for an arbitrary shop URL.
 *
 * @returns React Query mutation returning preview image data.
 */
export function useFetchPreviewImage() {
  return useMutation({
    mutationFn: (url: string) =>
      api.post<{ ogImage: string | null }>("/admin/preview-image", { url }),
  });
}

/**
 * Loads a preview OG image for an arbitrary shop URL.
 *
 * @param url - Target shop URL or `null` to disable loading.
 * @returns React Query result with preview image data.
 */
export function usePreviewImage(url: string | null) {
  return useQuery({
    queryKey: ["preview-image", url],
    queryFn: () => api.post<{ ogImage: string | null }>("/admin/preview-image", { url }),
    enabled: typeof url === "string" && url.trim().length > 0,
  });
}

export function useSetShopOgImage(shopId: number) {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ogImage: string | null) =>
      api.patch<{ ogImage: string | null }>(`/admin/shops/${shopId}/og-image`, { ogImage }),
    onSuccess: ({ ogImage }) => {
      qc.setQueryData<AdminShopDetail>(getAdminShopQueryKey(shopId, user), (current) =>
        current ? { ...current, ogImage } : current,
      );
      qc.invalidateQueries({ queryKey: profileKey(shopId) });
      qc.invalidateQueries({ queryKey: ["shop", shopId] });
      qc.invalidateQueries({ queryKey: ["shops-admin"] });
    },
  });
}

/**
 * Loads the current admin's reminder for a specific shop.
 *
 * @param shopId - Shop id or `null` to disable fetching.
 * @returns React Query result with reminder or `null`.
 */
export function useShopReminder(shopId: number | null) {
  return useQuery({
    queryKey: ["shop-reminder", shopId],
    queryFn: () => api.get<ShopReminder | null>(`/admin/shops/${shopId}/reminder`),
    enabled: shopId !== null && shopId !== 0,
  });
}

/**
 * Sets or replaces the reminder for a shop.
 *
 * @param shopId - Shop id.
 * @returns React Query mutation.
 */
export function useSetShopReminder(shopId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      remindAt,
      note,
      isActive,
      recurrence,
      recurrenceCustomDays,
      recurrenceUnit,
      recurrenceDaysOfWeek,
      sendEmail,
      emailTemplateId,
    }: {
      remindAt: string;
      note?: string | null;
      isActive?: boolean;
      recurrence?: string;
      recurrenceCustomDays?: number | null;
      recurrenceUnit?: string | null;
      recurrenceDaysOfWeek?: string | null;
      sendEmail?: boolean;
      emailTemplateId?: number | null;
    }) =>
      api.post<ShopReminder>(`/admin/shops/${shopId}/reminder`, {
        remindAt,
        note,
        isActive,
        recurrence,
        recurrenceCustomDays,
        recurrenceUnit,
        recurrenceDaysOfWeek,
        sendEmail,
        emailTemplateId,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["shop-reminder", shopId] });
      qc.invalidateQueries({ queryKey: ["shops-admin"] });
    },
  });
}

/**
 * Deletes the reminder for a shop.
 *
 * @param shopId - Shop id.
 * @returns React Query mutation.
 */
export function useDeleteShopReminder(shopId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete(`/admin/shops/${shopId}/reminder`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["shop-reminder", shopId] });
      qc.invalidateQueries({ queryKey: ["shops-admin"] });
    },
  });
}
