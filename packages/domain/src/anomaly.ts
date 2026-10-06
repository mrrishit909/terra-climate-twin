// Spatiotemporal anomaly detection, "unusual for its year": each cell's departure from the forced signal of that year (the field
// without internal variability), scaled by the cell's 1951-1980 interannual spread; then connected regions of |z| >= threshold
// (8-neighbour, wrapping in longitude), ranked by area. A fixed-baseline anomaly map is the temperature layer itself.
import { DEG, NX, NY, latOf, lonOf, type Grid } from "./geo.ts";
import { field, type Context, type Scenario, type Variable } from "./climate.ts";

export interface Baseline { mean: Grid; sd: Grid }
const cache = new Map<string, Baseline>();
export function baseline(v: Variable, ctx: Context, from = 1951, to = 1980): Baseline {
  const key = `${v}:${from}:${to}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const n = to - from + 1, s = new Float64Array(NX * NY), q = new Float64Array(NX * NY);
  for (let y = from; y <= to; y++) {
    const g = field(v, y, "middle", 0, ctx), f = field(v, y, "middle", 0, ctx, true);
    for (let i = 0; i < g.length; i++) { const r = g[i] - f[i]; s[i] += r; q[i] += r * r; }
  }
  const mean = new Float32Array(NX * NY), sd = new Float32Array(NX * NY);
  for (let i = 0; i < mean.length; i++) { mean[i] = s[i] / n; sd[i] = Math.sqrt(Math.max(1e-6, q[i] / n - mean[i] ** 2) * (n / (n - 1))); }
  const b = { mean, sd };
  cache.set(key, b);
  return b;
}

/** z of (value - forced value) against the baseline residual spread */
export const zScores = (g: Grid, forced: Grid, b: Baseline): Grid => Float32Array.from(g, (v, i) => (v - forced[i] - b.mean[i]) / b.sd[i]);

export interface AnomalyRegion { cells: number; areaMkm2: number; meanZ: number; peakZ: number; centroid: [number, number]; sign: 1 | -1 }
export function anomalyRegions(z: Grid, threshold = 2, minCells = 3): AnomalyRegion[] {
  const seen = new Uint8Array(NX * NY), out: AnomalyRegion[] = [];
  const cellArea = (y: number) => (111.32 * 2.5) ** 2 * Math.cos(latOf(y) * DEG) / 1e6; // million km2
  for (let start = 0; start < z.length; start++) {
    if (seen[start] || !(Math.abs(z[start]) >= threshold)) continue;
    const sign = z[start] > 0 ? 1 : -1, stack = [start];
    seen[start] = 1;
    let cells = 0, area = 0, sz = 0, peak = 0, cx = 0, cy = 0, sxs = 0, sxc = 0;
    while (stack.length) {
      const i = stack.pop()!, x = i % NX, y = (i - x) / NX, a = cellArea(y);
      cells++; area += a; sz += z[i]; if (Math.abs(z[i]) > Math.abs(peak)) peak = z[i];
      sxs += Math.sin(lonOf(x) * DEG) * a; sxc += Math.cos(lonOf(x) * DEG) * a; cy += latOf(y) * a; cx += a;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const yy = y + dy; if (yy < 0 || yy >= NY) continue;
        const j = yy * NX + (((x + dx) % NX) + NX) % NX;
        if (!seen[j] && z[j] * sign >= threshold) { seen[j] = 1; stack.push(j); }
      }
    }
    if (cells >= minCells) out.push({ cells, areaMkm2: +area.toFixed(2), meanZ: +(sz / cells).toFixed(2), peakZ: +peak.toFixed(2), centroid: [+(Math.atan2(sxs, sxc) / DEG).toFixed(1), +(cy / cx).toFixed(1)], sign });
  }
  return out.sort((a, b) => b.areaMkm2 - a.areaMkm2);
}

export function anomalies(v: Variable, year: number, s: Scenario, ctx: Context, threshold = 2) {
  const m = year <= 2024 ? 0 : 1;
  const z = zScores(field(v, year, s, m, ctx), field(v, year, s, m, ctx, true), baseline(v, ctx));
  return { z, regions: anomalyRegions(z, threshold) };
}
