import { createHash } from "node:crypto";

export function smtp2goId(value: unknown) {
  if (typeof value !== "string") return;
  const id = value.trim();
  return /^[\x21-\x7e]{1,255}$/.test(id) ? id : undefined;
}

export function providerMessageDigest(id: string) {
  return createHash("sha256").update(id.trim(), "utf8").digest("hex");
}
