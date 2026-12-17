const day = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Vienna",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function archiveName(exportedAt: string, shopName: string) {
  // Leave room for the date, extension and the OS duplicate suffix on UTF-8 filesystems.
  const safe = shopName
    .normalize("NFC")
    .replace(/[\s\p{Cc}\p{Cf}<>:"/\\|?*_]+/gu, "_")
    .replace(/^[._]+|[._]+$/g, "");
  const encoder = new TextEncoder();
  let name = "";
  for (const char of safe) {
    if (encoder.encode(name + char).length > 200) break;
    name += char;
  }
  return day.format(new Date(exportedAt)) + "_shopdata_" + (name.replace(/[._]+$/g, "") || "Shop");
}
