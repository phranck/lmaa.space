import { FRONTEND_URL } from "@/lib/env.ts";

export function resolveDashboardMediaUrl(url: string): string {
  return url;
}

// The media redirect requires same-origin loads. Vite proxies this route for
// display only. Keep the public address for storage, sharing and email delivery.
export function resolveDashboardMediaPreviewUrl(url: string): string {
  if (!import.meta.env.DEV || typeof window === "undefined") return url;
  const frontend = URL.parse(FRONTEND_URL);
  if (
    !frontend ||
    !["http:", "https:"].includes(frontend.protocol) ||
    frontend.username ||
    frontend.password
  )
    return url;
  if (!url.startsWith(frontend.origin + "/")) return url;
  const suffix = url.slice(frontend.origin.length);
  if (!/^\/api\/v1\/media\/[1-9]\d*\/content(?:[?#]|$)/.test(suffix) || /\s/.test(suffix))
    return url;
  return window.location.origin + suffix;
}
