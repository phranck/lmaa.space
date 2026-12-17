import { formatDate, type PublicShopDetail } from "@lmaa/shared";

const labels = {
  editorial: "Zuletzt von der Redaktion geändert am",
  operator: "Zuletzt vom Shopbetreiber geändert am",
};

export function shopDate({
  createdAt,
  lastEdit,
}: Pick<PublicShopDetail, "createdAt" | "lastEdit">) {
  const timestamp = lastEdit?.at ?? createdAt;
  return {
    label: lastEdit ? labels[lastEdit.actor] : "Erstellt am",
    timestamp,
    date: formatDate(timestamp),
  };
}
