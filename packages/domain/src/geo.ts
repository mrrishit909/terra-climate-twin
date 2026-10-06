// The global grid, sampling, polygons and Web Mercator tiles. Grid: 2.5 degree cells, 144 x 72, row 0 = southernmost (-88.75).
export const NX = 144, NY = 72, DLON = 360 / NX, DLAT = 180 / NY;
export const DEG = Math.PI / 180;
export const R_EARTH_KM = 6371;

export const lonOf = (x: number) => -180 + (x + 0.5) * DLON;
export const latOf = (y: number) => -90 + (y + 0.5) * DLAT;
export const idx = (x: number, y: number) => y * NX + ((x % NX) + NX) % NX;
export type Grid = Float32Array; // NX * NY values

/** Bilinear sample at (lon, lat), wrapping in longitude and clamping at the poles. */
export function sample(g: Grid, lon: number, lat: number): number {
  const fx = (lon + 180) / DLON - 0.5, fy = Math.min(NY - 1, Math.max(0, (lat + 90) / DLAT - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0, y1 = Math.min(NY - 1, y0 + 1);
  const a = g[idx(x0, y0)], b = g[idx(x0 + 1, y0)], c = g[idx(x0, y1)], d = g[idx(x0 + 1, y1)];
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

/**
 * Downscaling interface: value at a point from cell values, bilinear over the defined corners, renormalised; if none of the four is
 * defined (a coastal point whose cells are all land, for an ocean variable), the nearest defined cell within two rings.
 * ponytail: bilinear only; a statistical downscaler (elevation, coast distance) plugs in here.
 */
export function downscale(cell: (x: number, y: number) => number, lon: number, lat: number): number {
  const fx = (lon + 180) / DLON - 0.5, fy = Math.min(NY - 1, Math.max(0, (lat + 90) / DLAT - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0, y1 = Math.min(NY - 1, y0 + 1);
  const pts: [number, number, number][] = [[x0, y0, (1 - tx) * (1 - ty)], [x0 + 1, y0, tx * (1 - ty)], [x0, y1, (1 - tx) * ty], [x0 + 1, y1, tx * ty]];
  let s = 0, w = 0;
  for (const [x, y, k] of pts) { const v = cell(x, y); if (Number.isFinite(v) && k > 0) { s += v * k; w += k; } }
  if (w > 0) return s / w;
  for (let r = 1; r <= 2; r++) {
    let best = NaN, bd = Infinity;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const y = Math.min(NY - 1, Math.max(0, Math.round(fy) + dy)), x = Math.round(fx) + dx, v = cell(x, y);
      const d = dx * dx + dy * dy;
      if (Number.isFinite(v) && d < bd) { bd = d; best = v; }
    }
    if (Number.isFinite(best)) return best;
  }
  return NaN;
}

/** Area-weighted mean (cos latitude), optionally over a mask. */
export function areaMean(g: Grid, mask?: Uint8Array): number {
  let s = 0, w = 0;
  for (let y = 0; y < NY; y++) {
    const c = Math.cos(latOf(y) * DEG);
    for (let x = 0; x < NX; x++) { const i = y * NX + x; if (mask && !mask[i]) continue; const v = g[i]; if (!Number.isFinite(v)) continue; s += v * c; w += c; }
  }
  return s / w;
}

export function haversineKm(lon1: number, lat1: number, lon2: number, lat2: number) {
  const a = Math.sin(((lat2 - lat1) * DEG) / 2) ** 2 + Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * Math.sin(((lon2 - lon1) * DEG) / 2) ** 2;
  return 2 * R_EARTH_KM * Math.asin(Math.sqrt(a));
}

export type Ring = [number, number][];
export type Polygon = Ring[]; // outer ring then holes
/** Ray-casting point-in-polygon on lon/lat rings (holes subtract). */
export function inPolygon(p: Polygon, lon: number, lat: number): boolean {
  let inside = false;
  for (const ring of p) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** Land fraction per grid cell, by testing a 4 x 4 sub-sample of each cell against the land polygons. */
export function rasterizeLand(polys: Polygon[]): Float32Array {
  const out = new Float32Array(NX * NY);
  const boxes = polys.map((p) => { let a = 180, b = 90, c = -180, d = -90; for (const [x, y] of p[0]) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); } return [a, b, c, d]; });
  for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) {
    let hits = 0;
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const lon = -180 + (x + (sx + 0.5) / 4) * DLON, lat = -90 + (y + (sy + 0.5) / 4) * DLAT;
      for (let k = 0; k < polys.length; k++) { const b = boxes[k]; if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) continue; if (inPolygon(polys[k], lon, lat)) { hits++; break; } }
    }
    out[y * NX + x] = hits / 16;
  }
  return out;
}

// ---------- Web Mercator (EPSG:3857) XYZ tiles, 256 px ----------
export const TILE = 256;
export const MAX_LAT = 85.0511287798;
/** Tile (z, x, y) bounds in degrees: west, south, east, north. */
export function tileBounds(z: number, x: number, y: number): [number, number, number, number] {
  const n = 2 ** z;
  const lat = (t: number) => Math.atan(Math.sinh(Math.PI * (1 - (2 * t) / n))) / DEG;
  return [(x / n) * 360 - 180, lat(y + 1), ((x + 1) / n) * 360 - 180, lat(y)];
}
/** Global pixel coordinates at zoom z for a lon/lat, and back. */
export function lonLatToPixel(lon: number, lat: number, z: number): [number, number] {
  const n = TILE * 2 ** z, l = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * DEG;
  return [((lon + 180) / 360) * n, ((1 - Math.log(Math.tan(l) + 1 / Math.cos(l)) / Math.PI) / 2) * n];
}
export function pixelToLonLat(px: number, py: number, z: number): [number, number] {
  const n = TILE * 2 ** z;
  return [(px / n) * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / n))) / DEG];
}
/** Resample a grid into one tile (row-major, top row first); NaN outside valid tile range. */
export function renderTile(g: Grid, z: number, x: number, y: number, size = TILE): Float32Array {
  const n = 2 ** z;
  if (!Number.isInteger(z) || z < 0 || z > 12 || x < 0 || y < 0 || x >= n || y >= n) throw new RangeError("tile out of range");
  const out = new Float32Array(size * size);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const [lon, lat] = pixelToLonLat((x * size + i + 0.5) * (TILE / size), (y * size + j + 0.5) * (TILE / size), z);
    out[j * size + i] = sample(g, lon, lat);
  }
  return out;
}
