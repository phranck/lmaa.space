import { useQuery } from "@tanstack/react-query";

import { useAuth } from "@/features/auth/AuthContext.tsx";
import { api } from "@/lib/api.ts";

export const operatorPath = (id: number) => `/admin/shops/${id}/operator`;
export const profileKey = (id: number | null) => ["operator-profile", id] as const;
type Profile = { logo: string | null; originalImage: string | null };

export function useShopOperator(id: number | null) {
  const { user } = useAuth();
  const enabled = id !== null && (user?.role === "admin" || user?.role === "owner");
  const profile = useQuery({
    queryKey: profileKey(id),
    queryFn: () => api.get<Profile>(operatorPath(id!) + "/profile"),
    enabled,
    gcTime: 0,
  });
  return { enabled, profile };
}
