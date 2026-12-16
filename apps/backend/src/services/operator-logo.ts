import { lookup } from "node:dns/promises";
import { get } from "node:https";
import { isIPv4 } from "node:net";

import sharp from "sharp";

import { HttpError } from "../lib/http.js";
import { detectImageType, isPrivateIp } from "../lib/validate.js";

const maxBytes = 5 * 1024 * 1024;
const maxPixels = 16_000_000;
const maxEdge = 384;
const maxOutputBytes = 128 * 1024;

function isPublicAddress(address: string) {
  if (!isIPv4(address) || isPrivateIp(address)) return false;
  const [a, b, c] = address.split(".").map(Number);
  // Exclude special-use, documentation, benchmark, multicast and reserved ranges.
  return (
    a < 224 &&
    !(a === 192 && ((b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) &&
    !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113)
  );
}

async function download(source: string) {
  if (source.length > 2048 || !/^https:\/\//i.test(source)) throw Error();
  const url = new URL(source);
  if (
    url.port ||
    url.username ||
    url.password ||
    !url.hostname.includes(".") ||
    url.hostname.includes(":") ||
    /\.(localhost|internal|local)\.?$/.test(url.hostname)
  )
    throw Error();

  const addresses = await lookup(url.hostname, { all: true, family: 4 });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address)))
    throw Error();

  // Pin one verified IPv4 address, retaining the URL hostname for TLS and Host.
  // Never reuse sockets or follow redirects, including redirects to private hosts.
  return new Promise<Buffer>((resolve, reject) => {
    get(
      url,
      {
        agent: false,
        family: 4,
        lookup: (_host, _options, done) => done(null, addresses[0].address, 4),
        signal: AbortSignal.timeout(8000),
      },
      (res) => {
        res.on("error", reject);
        if (res.statusCode !== 200 || Number(res.headers["content-length"]) > maxBytes) {
          res.destroy();
          reject(Error());
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > maxBytes) {
            res.destroy();
            reject(Error());
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => resolve(Buffer.concat(chunks)));
      },
    ).on("error", reject);
  });
}

function upload(source: string) {
  const prefix = /^data:image\/(png|jpeg|webp|gif|avif);base64,/.exec(source);
  if (!prefix) throw Error();
  const encoded = source.slice(prefix[0].length);
  if (encoded.length > Math.ceil(maxBytes / 3) * 4) throw Error();
  const input = Buffer.from(encoded, "base64");
  if (input.toString("base64") !== encoded || detectImageType(input) !== prefix[1]) throw Error();
  return input;
}

/**
 * Accept a direct HTTPS image or a base64 upload (5 MiB, 16 MP maximum).
 * Store only the first frame as metadata-free WebP, up to 384 × 384 and 128 KiB.
 * Explicit null removes the override and restores the original shop image.
 */
export async function compactLogo(source: string | null): Promise<string | null> {
  if (source === null) return null;
  try {
    const input = source.startsWith("data:") ? upload(source) : await download(source);
    if (input.length > maxBytes || !detectImageType(input)) throw Error();
    const image = await sharp(input, { limitInputPixels: maxPixels, failOn: "warning" })
      .rotate()
      .resize(maxEdge, maxEdge, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
    if (image.length > maxOutputBytes) throw Error();
    return "data:image/webp;base64," + image.toString("base64");
  } catch {
    throw new HttpError(
      422,
      "Bitte verwende ein gültiges Bild bis 5 MiB und 16 Megapixel oder eine direkte HTTPS-Bildadresse.",
      "INVALID_LOGO",
    );
  }
}
