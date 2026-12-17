import { formatDate, type PublicShopDetail } from "@lmaa/shared";

export function shopDate({
  createdAt,
  operatorUpdatedAt,
}: Pick<PublicShopDetail, "createdAt" | "operatorUpdatedAt">) {
  const timestamp = operatorUpdatedAt ?? createdAt;
  return {
    label: operatorUpdatedAt
      ? "Zuletzt vom Shopbetreiber aktualisiert am"
      : "Shop-Eintrag erstellt am",
    timestamp,
    date: formatDate(timestamp),
  };
}
