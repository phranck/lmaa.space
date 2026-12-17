import type { ExportSnapshot } from "@lmaa/shared";

import { operator } from "./editor";

type LogoShop = Pick<ExportSnapshot["shop"], "id" | "logo" | "ogImage">;

// Never contact the image host from the browser. The authenticated preview
// pins a public IP, rejects redirects and returns a bounded, metadata-free WebP.
async function standardLogo({ id, ogImage }: LogoShop, editorialToken?: string) {
  if (!ogImage || !/^https:\/\//i.test(ogImage)) return null;
  const url = new URL(ogImage);
  if (url.username || url.password || url.search || url.hash) return null;
  const { logo } = await operator<{ logo: string }>(
    id,
    "logo-preview",
    { source: ogImage },
    editorialToken,
  );
  return logo;
}

export async function archiveLogo(
  shop: LogoShop,
  editorialToken?: string,
): Promise<{ path: string; bytes: Uint8Array } | null> {
  try {
    const source = shop.logo ?? (await standardLogo(shop, editorialToken));
    const match = /^data:image\/(webp|png|jpeg|gif|avif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(
      source ?? "",
    );
    if (!match) return null;
    return {
      path: `assets/logo.${match[1]}`,
      bytes: Uint8Array.from(atob(match[2]), (char) => char.charCodeAt(0)),
    };
  } catch {
    // Match the live avatar's initial when an image is unavailable.
    return null;
  }
}
