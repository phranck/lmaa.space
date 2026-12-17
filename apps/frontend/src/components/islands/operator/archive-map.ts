import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";

import { DETAIL_ZOOM, MARKER_SHAPE } from "../../../../../../packages/ui/src/shop-map-style";
import { escape } from "./archive-format";

// Web Mercator at Leaflet's default detail scale. OpenMapTiles stops at
// z14, so one tile covers 512 CSS pixels at the public map's z15.
const count = 2 ** 14;
const size = 256 * 2 ** (DETAIL_ZOOM - 14);
const width = 800;
const height = 400;
const world = count * size;

type Label = { name: string; x: number; y: number; angle: number; length: number };
type Tile = { left: number; top: number; x: number; y: number };

function viewport(lat: number, lon: number) {
  const x = Math.round(((lon + 180) / 360) * world) - width / 2;
  const y =
    Math.round(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) * world) / 2) -
    height / 2;
  const tiles: Tile[] = [];
  for (let i = Math.floor(x / size); i * size < x + width; i++) {
    for (let j = Math.max(0, Math.floor(y / size)); j * size < y + height && j < count; j++) {
      tiles.push({ left: i * size - x, top: j * size - y, x: (i + count) % count, y: j });
    }
  }
  return tiles;
}

// Clip street segments to the visible area before measuring how much
// room they offer for a name. Long streets often cross the image boundary.
function collectLabels(name: string, lines: { x: number; y: number }[][], labels: Label[]) {
  for (const line of lines) {
    for (let index = 1; index < line.length; index++) {
      const start = line[index - 1],
        end = line[index];
      const dx = end.x - start.x,
        dy = end.y - start.y;
      const startRatio = Math.max(
        0,
        ...[
          [start.x, dx, width],
          [start.y, dy, height],
        ].map(([v, d, max]) => (d > 0 ? -v / d : d < 0 ? (max - v) / d : 0)),
      );
      const endRatio = Math.min(
        1,
        ...[
          [start.x, dx, width],
          [start.y, dy, height],
        ].map(([v, d, max]) => (d > 0 ? (max - v) / d : d < 0 ? -v / d : 1)),
      );
      const length = (endRatio - startRatio) * Math.hypot(dx, dy);
      if (length < name.length * 6) continue;
      const midpoint = (startRatio + endRatio) / 2;
      labels.push({
        name,
        x: Math.round(start.x + dx * midpoint),
        y: Math.round(start.y + dy * midpoint),
        angle: Math.round((Math.atan(dy / dx) * 180) / Math.PI),
        length,
      });
    }
  }
}

function renderTile(data: ArrayBuffer, tile: Tile, labels: Label[]) {
  const layers = new VectorTile(new PbfReader(data)).layers;
  const areas: string[] = [];
  const roads: string[] = [];
  const edges: string[] = [];
  const { left, top } = tile;
  for (const key of [
    "landuse",
    "landcover",
    "water",
    "waterway",
    "building",
    "transportation",
    "transportation_name",
  ]) {
    const layer = layers[key];
    if (!layer) continue;
    const scale = size / layer.extent;
    for (let i = 0; i < layer.length; i++) {
      const feature = layer.feature(i);
      if (feature.type < 2) continue;
      const cls = String(feature.properties.class);
      const geometry = feature.loadGeometry();
      const lines = geometry.map((line) =>
        line.map((point) => ({
          x: Math.round((left + point.x * scale) * 10) / 10,
          y: Math.round((top + point.y * scale) * 10) / 10,
        })),
      );
      const points = lines.flat();
      if (
        !points.length ||
        points.every((p) => p.x < 0) ||
        points.every((p) => p.x > width) ||
        points.every((p) => p.y < 0) ||
        points.every((p) => p.y > height)
      )
        continue;
      if (key === "transportation_name") {
        const name = feature.properties.name;
        if (typeof name !== "string" || !name || name.length > 60) continue;
        collectLabels(name, lines, labels);
        continue;
      }
      const d = lines
        .map(
          (line) =>
            "M" + line.map((p) => p.x + " " + p.y).join("L") + (feature.type === 3 ? "Z" : ""),
        )
        .join("");
      const path = (style: string) => '<path d="' + d + '" ' + style + "/>";
      if (key === "waterway") areas.push(path('fill="none" stroke="#aad3df" stroke-width="3"'));
      else if (key === "transportation" && feature.type === 2) {
        const major = ["motorway", "trunk", "primary", "secondary", "tertiary"].includes(cls);
        const color =
          cls === "motorway"
            ? "#e892a2"
            : cls === "primary" || cls === "trunk"
              ? "#fcd6a4"
              : cls === "secondary"
                ? "#f7fabf"
                : "white";
        const lineWidth = major ? 12 : cls === "minor" ? 8 : 4;
        if (["rail", "transit"].includes(cls)) roads.push(path('stroke="#888" stroke-width="2"'));
        else if (["path", "track"].includes(cls))
          roads.push(path('stroke="#c99180" stroke-dasharray="3 2" stroke-width="1.5"'));
        else {
          edges.push(path('stroke="#bbb" stroke-width="' + (lineWidth + 2) + '"'));
          roads.push(path('stroke="' + color + '" stroke-width="' + lineWidth + '"'));
        }
      } else if (feature.type === 3) {
        const color =
          key === "water"
            ? "#aad3df"
            : key === "building"
              ? "#d9d0c9"
              : key === "transportation"
                ? "#dddde8"
                : ["grass", "meadow", "park", "garden", "recreation_ground"].includes(cls)
                  ? "#c8facc"
                  : ["wood", "forest"].includes(cls)
                    ? "#add19e"
                    : cls === "residential"
                      ? "#e0dfdf"
                      : null;
        if (color) areas.push(path('fill="' + color + '"'));
      }
    }
  }
  if (!areas.length && !roads.length) return "";
  const id = "tile-" + tile.x + "-" + tile.y;
  return `<clipPath id="${id}"><rect x="${left}" y="${top}" width="${size}" height="${size}"/></clipPath><g clip-path="url(#${id})" fill-rule="evenodd">${areas.join("")}<g fill="none" stroke-linejoin="round" stroke-linecap="round">${edges.join("")}${roads.join("")}</g></g>`;
}

function streetNames(labels: Label[]) {
  const placed = [{ x: 400, y: 180, w: 18, h: 26 }];
  const names = new Set<string>();
  const output: string[] = [];
  for (const { name, x, y, angle } of labels.sort((a, b) => b.length - a.length)) {
    if (names.has(name)) continue;
    const radians = (angle * Math.PI) / 180;
    const w = 9 + Math.abs(Math.cos(radians)) * name.length * 3.4;
    const h = 9 + Math.abs(Math.sin(radians)) * name.length * 3.4;
    if (
      x < w ||
      y < h ||
      x + w > width ||
      y + h > height ||
      placed.some((p) => Math.abs(p.x - x) < w + p.w && Math.abs(p.y - y) < h + p.h)
    )
      continue;
    names.add(name);
    placed.push({ x, y, w, h });
    output.push(
      `<text transform="translate(${x} ${y}) rotate(${angle})" y="4">${escape(name)}</text>`,
    );
  }
  return output.join("");
}

export async function archiveMap(
  latitude: number | null,
  longitude: number | null,
): Promise<string> {
  if (
    latitude === null ||
    longitude === null ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  )
    return "";
  const location = `${latitude}°, ${longitude}°`;
  const unavailable = `<figure class="archive-map"><figcaption>${location} · Straßenkarte nicht verfügbar</figcaption></figure>`;
  if (Math.abs(latitude) > 85.05112878) return unavailable;
  const labels: Label[] = [];
  const tiles = viewport(latitude, longitude);
  const fragments: string[] = [];
  try {
    const signal = AbortSignal.timeout(15000);
    for (let i = 0; i < tiles.length; i += 4) {
      const parts = await Promise.all(
        tiles.slice(i, i + 4).map(async (tile) => {
          const response = await fetch(`/archive-map/${tile.x}/${tile.y}.pbf`, {
            credentials: "omit",
            referrerPolicy: "no-referrer",
            signal,
          });
          if (!response.ok) throw new Error("Missing vector tile");
          return renderTile(await response.arrayBuffer(), tile, labels);
        }),
      );
      fragments.push(...parts);
    }
  } catch {
    return unavailable;
  }
  if (!fragments.some(Boolean)) return unavailable;
  return `<figure class="archive-map"><svg viewBox="0 0 800 400" role="img" aria-label="Standort auf der Straßenkarte, ${location}">
    <rect width="800" height="400" fill="#f2efe9"/>${fragments.join("")}
    <g fill="#333" text-anchor="middle" font-size="13" font-weight="500" stroke="white" stroke-width="3" paint-order="stroke">${streetNames(labels)}</g>
    <g transform="translate(388 159)">${MARKER_SHAPE}</g>
  </svg><figcaption>${location} · OpenFreeMap © OpenMapTiles · © OpenStreetMap-Mitwirkende (ODbL, openstreetmap.org/copyright)</figcaption></figure>`;
}
