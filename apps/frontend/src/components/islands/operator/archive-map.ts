/// <reference types="astro/client" />

import rawAtlas from "./archive-map-data.txt?raw";

// Public domain, https://www.naturalearthdata.com/about/terms-of-use/
// nvkelso/natural-earth-vector v5.1.2, 50m admin_0_countries and lakes,
// 10m populated_places (German labels, descending population). Polygon
// paths are simplified and stored in hundredths of a degree, north up.
type Shape = [west: number, south: number, east: number, north: number, path: string];
const atlas: {
  countries: Shape[];
  lakes: Shape[];
  cities: [longitude: number, latitude: number, name: string][];
} = JSON.parse(rawAtlas);

const water = "#badeeb";
const centerX = 400;
const centerY = 200;

export function archiveMap(latitude: number | null, longitude: number | null): string {
  if (
    latitude === null ||
    longitude === null ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  )
    return "";

  // Local equirectangular projection with the shop at the standard parallel.
  // Widen the view in sparsely populated areas until there is regional context.
  const aspect = Math.max(0.05, Math.cos((latitude * Math.PI) / 180));
  const cities = atlas.cities.map(([lon, lat, name]) => ({
    dx: (((lon - longitude + 540) % 360) - 180) * aspect,
    dy: latitude - lat,
    name,
  }));
  const scale =
    [120, 60, 30, 15].find(
      (s) =>
        cities.filter(({ dx, dy }) => Math.abs(dx * s) < 320 && Math.abs(dy * s) < 175).length >= 4,
    ) ?? 6;
  const sx = scale * aspect;
  const shapes = (layer: Shape[]) => {
    const paths = [];
    for (const offset of [-360, 0, 360]) {
      const meridian = longitude + offset;
      const visible = layer.filter(
        ([west, south, east, north]) =>
          (west - meridian) * sx <= centerX &&
          (meridian - east) * sx <= centerX &&
          (latitude - north) * scale <= centerY &&
          (south - latitude) * scale <= centerY,
      );
      if (visible.length) {
        paths.push(
          `<g transform="translate(${centerX - meridian * sx} ${centerY + latitude * scale}) scale(${sx / 100} ${scale / 100})">${visible.map(([, , , , d]) => `<path d="${d}" vector-effect="non-scaling-stroke"/>`).join("")}</g>`,
        );
      }
    }
    return paths.join("");
  };

  const labels = [];
  const occupied = [{ left: 382, right: 418, top: 150, bottom: 186 }];
  for (const { dx, dy, name } of cities) {
    const x = Math.round(centerX + dx * scale);
    const y = Math.round(centerY + dy * scale);
    if (x < 10 || x > 790 || y < 17 || y > 383) continue;
    const width = name.length * 11 + 12;
    for (const side of [x <= centerX ? -1 : 1, x <= centerX ? 1 : -1]) {
      const left = side < 0 ? x - width : x - 5;
      const right = side < 0 ? x + 5 : x + width;
      const top = y - 12,
        bottom = y + 12;
      if (
        left < 5 ||
        right > 795 ||
        occupied.some(
          (box) => left < box.right && right > box.left && top < box.bottom && bottom > box.top,
        )
      )
        continue;
      occupied.push({ left, right, top, bottom });
      const label = name.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
      labels.push(
        `<circle cx="${x}" cy="${y}" r="3.5"/><text x="${x + side * 9}" y="${y + 6}" text-anchor="${side < 0 ? "end" : "start"}">${label}</text>`,
      );
      break;
    }
  }

  return `<figure class="archive-map"><svg viewBox="0 0 800 400" role="img" aria-label="Standort auf der Übersichtskarte, ${latitude}°, ${longitude}°">
    <rect width="800" height="400" fill="${water}"/>
    <g fill="#f3f2e7" stroke="#90a398" fill-rule="evenodd">${shapes(atlas.countries)}</g>
    <g fill="${water}">${shapes(atlas.lakes)}</g>
    <g fill="#344650" font-size="18" font-weight="600" stroke="white" stroke-width="3" paint-order="stroke">${labels.join("")}</g>
    <g transform="translate(387.5 159)" fill="#d97706" stroke="#fff" stroke-width="2"><path d="M12.5 0C5.6 0 0 5.6 0 12.5 0 21.9 12.5 41 12.5 41S25 21.9 25 12.5C25 5.6 19.4 0 12.5 0Z"/><circle cx="12.5" cy="12.5" r="5" fill="#fff"/></g>
  </svg><figcaption>${latitude}°, ${longitude}° · Kartendaten von Natural Earth</figcaption></figure>`;
}
