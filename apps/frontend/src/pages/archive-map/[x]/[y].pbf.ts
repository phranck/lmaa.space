import type { APIRoute } from "astro";

// OpenFreeMap permits offline use with app identification. Browser fetch
// cannot reliably set a User-Agent. Never forward cookies, URL or headers.
const planet = "https://tiles.openfreemap.org/planet";
const media = "application/vnd.mapbox-vector-tile";
let catalog: Promise<string> | undefined;
let expires = 0;
let active = 0;
const waiting = new Set<() => void>();

// Allow multiple simultaneous exports without exceeding the provider's
// concurrency limit or accumulating work after the browser gives up.
async function acquire() {
  if (active < 4) {
    active++;
    return true;
  }
  if (waiting.size >= 16) return false;
  return new Promise<boolean>((resolve) => {
    const resume = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      waiting.delete(resume);
      resolve(false);
    }, 5000);
    waiting.add(resume);
  });
}

function release() {
  const next = waiting.values().next().value;
  if (next) {
    waiting.delete(next);
    next();
  } else active--;
}

function failure(status: 404 | 502 | 503, cause: string) {
  const code =
    status === 404
      ? "ARCHIVE_MAP_INVALID"
      : status === 503
        ? "ARCHIVE_MAP_BUSY"
        : "ARCHIVE_MAP_UNAVAILABLE";
  const errorId = crypto.randomUUID();
  const requestId = crypto.randomUUID();
  const details = JSON.stringify({
    code,
    errorId,
    requestId,
    status,
    operation: "archive-map",
    cause,
    outcome: status === 404 ? "rejected" : "failed",
  });
  if (status === 404) console.info(details);
  else console.error(details);
  const message =
    status === 404
      ? "Ungültiger Kartenausschnitt."
      : "Die Straßenkarte ist derzeit nicht verfügbar.";
  return Response.json(
    { error: { code, errorId, message } },
    { status, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } },
  );
}

class MapSourceError extends Error {}

async function download(url: string, limit: number, contentType: string) {
  const response = await fetch(url, {
    headers: { "User-Agent": "LMAA-ArchiveMap/1.0 (+https://lmaa.space)" },
    redirect: "error",
    signal: AbortSignal.timeout(6000),
  });
  const reader = response.body?.getReader();
  if (
    !reader ||
    !response.ok ||
    response.headers.get("content-type")?.split(";")[0] !== contentType
  ) {
    await reader?.cancel();
    throw new MapSourceError("Unexpected map response");
  }
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) return new Blob(chunks, { type: contentType });
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new MapSourceError("Map response exceeded limit");
    }
    chunks.push(new Uint8Array(value));
  }
}

async function currentVersion() {
  const metadata = await download(planet, 256 * 1024, "application/json");
  const template = JSON.parse(await metadata.text()).tiles?.[0];
  const version =
    /^https:\/\/tiles\.openfreemap\.org\/planet\/([\w-]{1,64})\/\{z\}\/\{x\}\/\{y\}\.pbf$/.exec(
      template,
    )?.[1];
  if (!version) throw new MapSourceError("Unexpected map catalog");
  return version;
}

function valid(value?: string) {
  return value !== undefined && /^(0|[1-9]\d{0,4})$/.test(value) && Number(value) < 16384;
}

export async function GET({ params: { x, y } }: Pick<Parameters<APIRoute>[0], "params">) {
  if (!valid(x) || !valid(y)) return failure(404, "Invalid tile index");
  if (!(await acquire())) return failure(503, "Map queue at capacity");
  try {
    if (!catalog || expires <= Date.now()) {
      expires = Date.now() + 3600_000;
      catalog = currentVersion().catch((error) => {
        catalog = undefined;
        throw error;
      });
    }
    const tile = await download(
      planet + "/" + (await catalog) + "/14/" + x + "/" + y + ".pbf",
      4 * 1024 * 1024,
      media,
    );
    return new Response(tile, {
      headers: {
        "Cache-Control": "public, max-age=86400",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  } catch (error) {
    return failure(
      502,
      error instanceof MapSourceError ? error.message : "Map provider request failed",
    );
  } finally {
    release();
  }
}
