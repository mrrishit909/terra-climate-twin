// Synthetic climate cubes. Nothing here is a climate model or real data: fields are built from a global warming trajectory per
// scenario, spatial patterns shaped like the real ones (polar amplification, land warming faster than ocean, wet-get-wetter,
// subtropical drying) and seeded internal variability per ensemble member. Every field is a pure function of
// (variable, year, scenario, member), so the browser and the API compute identical cubes without shipping them.
import { DEG, NX, NY, downscale, latOf, lonOf, type Grid } from "./geo.ts";
import { mulberry32 } from "./rng.ts";

export const SCENARIOS = ["low", "middle", "high"] as const;
export type Scenario = (typeof SCENARIOS)[number];
export const SCENARIO_LABEL: Record<Scenario, string> = { low: "Low emissions (synthetic)", middle: "Middle (synthetic)", high: "High emissions (synthetic)" };
export const VARIABLES = ["temperature", "ocean", "wildfire", "drought", "precipitation", "sealevel"] as const;
export type Variable = (typeof VARIABLES)[number];
export const UNITS: Record<Variable, string> = { temperature: "°C vs 1951–1980", ocean: "°C sea-surface vs 1951–1980", wildfire: "fire-weather index", drought: "drought index (σ)", precipitation: "% vs 1951–1980", sealevel: "cm vs 1951–1980" };
export const YEAR0 = 1950, YEAR1 = 2100, HIST_END = 2024;
/** member 0 is the synthetic "observed" world (the history the risk models are fitted to); 1..MEMBERS are the projection ensemble */
export const MEMBERS = 10;

export interface Context { land: Float32Array } // land fraction per cell (rasterised Natural Earth)

/** Area-mean of the warming pattern, so the pattern rescales the global trajectory without changing its global mean. */
const normCache = new WeakMap<Float32Array, number>();
function tNorm(ctx: Context) {
  let n = normCache.get(ctx.land);
  if (n === undefined) {
    let s = 0, w = 0;
    for (let y = 0; y < NY; y++) { const c = Math.cos(latOf(y) * DEG); for (let x = 0; x < NX; x++) { s += tempPattern(latOf(y), ctx.land[y * NX + x]) * c; w += c; } }
    n = s / w; normCache.set(ctx.land, n);
  }
  return n;
}

const smooth = (x: number) => x * x * (3 - 2 * x);
const TARGET_2100: Record<Scenario, number> = { low: 1.7, middle: 2.9, high: 4.7 };
const SHAPE: Record<Scenario, (x: number) => number> = { low: (x) => 1 - (1 - x) ** 2.2, middle: (x) => x ** 1.05, high: (x) => x ** 1.35 };

/** Global-mean warming (°C vs 1951-1980) without internal variability. */
export function globalWarming(year: number, s: Scenario): number {
  const hist = (y: number) => 1.08 * smooth(Math.min(1, Math.max(0, (y - YEAR0) / (HIST_END - YEAR0)))) ** 1.15;
  if (year <= HIST_END) return hist(year);
  const x = Math.min(1, (year - HIST_END) / (YEAR1 - HIST_END));
  return hist(HIST_END) + (TARGET_2100[s] - hist(HIST_END)) * SHAPE[s](x);
}
/** Global-mean sea-level rise (cm vs 1951-1980): accelerating with warming; the high scenario carries a fat upper tail per member. */
export function globalSeaLevel(year: number, s: Scenario, member: number): number {
  const rise = (y: number, sc: Scenario) => {
    if (y <= HIST_END) return 21 * ((y - YEAR0) / (HIST_END - YEAR0)) ** 1.4;
    const x = (y - HIST_END) / (YEAR1 - HIST_END), add = { low: 30, middle: 50, high: 82 }[sc];
    return 21 + add * x ** 1.45;
  };
  const base = rise(year, s);
  if (year <= HIST_END || member === 0) return base;
  const u = mulberry32(9000 + member)();
  const tail = s === "high" ? 0.35 : s === "middle" ? 0.2 : 0.12; // ice-sheet uncertainty, skewed upward
  return base + (base - 21) * tail * (Math.exp(1.2 * (u - 0.5)) - 0.85);
}

// ---------- internal variability: a few large-scale waves with AR(1) amplitudes per member ----------
const K = 10;
interface Waves { kx: Int8Array; ky: Float32Array; ph: Float32Array }
const waveCache = new Map<number, Waves>();
function waves(member: number, salt: number): Waves {
  const key = member * 100 + salt;
  let w = waveCache.get(key);
  if (!w) {
    const u = mulberry32(1000 + key);
    w = { kx: new Int8Array(K), ky: new Float32Array(K), ph: new Float32Array(K) };
    for (let k = 0; k < K; k++) { w.kx[k] = 1 + Math.floor(u() * 5); w.ky[k] = 1 + u() * 3.5; w.ph[k] = u() * 6.283; }
    waveCache.set(key, w);
  }
  return w;
}
const ampCache = new Map<string, Float32Array>();
/** AR(1) amplitudes (phi 0.6) for each wave, per member and year: same inputs, same numbers. */
function amps(member: number, salt: number, year: number): Float32Array {
  const key = `${member}:${salt}:${year}`;
  let a = ampCache.get(key);
  if (a) return a;
  const prev = year > YEAR0 ? amps(member, salt, year - 1) : new Float32Array(K);
  const u = mulberry32((member * 7919 + salt * 104729 + year * 31) >>> 0);
  a = new Float32Array(K);
  for (let k = 0; k < K; k++) { const z = Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(6.283 * u()); a[k] = 0.6 * prev[k] + 0.8 * z; }
  if (ampCache.size > 20000) ampCache.clear();
  ampCache.set(key, a);
  return a;
}
function noiseAt(member: number, salt: number, year: number, x: number, y: number) {
  const w = waves(member, salt), a = amps(member, salt, year), lon = lonOf(x) * DEG, lat = latOf(y) * DEG;
  let s = 0;
  for (let k = 0; k < K; k++) s += a[k] * Math.cos(w.kx[k] * lon + w.ph[k]) * Math.cos(w.ky[k] * lat + w.ph[k] * 0.5);
  return s / Math.sqrt(K);
}

// ---------- patterns ----------
function tempPattern(lat: number, land: number) {
  const a = Math.abs(lat) / 90;
  return (1 + 1.7 * a * a * (lat > 0 ? 1.25 : 0.7)) * (0.82 + 0.5 * land);
}
function precipPattern(lat: number) { // % change per °C of global warming
  const a = Math.abs(lat);
  return a < 12 ? 2.5 : a < 38 ? -4.5 * Math.sin(((a - 12) / 26) * Math.PI) : a < 60 ? 3 : 6;
}
/** Baseline fire weather by latitude band for land (subtropical dry belts and boreal summers high). */
function fireBase(lat: number) {
  const a = Math.abs(lat);
  return 18 + 30 * Math.exp(-(((a - 28) / 10) ** 2)) + 14 * Math.exp(-(((a - 60) / 8) ** 2));
}

/** One variable in one grid cell for one member and an integer year (NaN where the variable is undefined, e.g. sea level on land). */
export function cellValue(v: Variable, year: number, s: Scenario, member: number, x: number, y: number, ctx: Context, forced = false): number {
  const yr = Math.round(Math.min(YEAR1, Math.max(YEAR0, year)));
  const m = yr <= HIST_END ? 0 : member; // historical years share member 0's weather (one observed past); projections diverge from 2025
  const G = globalWarming(yr, s), lat = latOf(y), i = y * NX + (((x % NX) + NX) % NX), land = ctx.land[i];
  const gNoise = forced ? 0 : 0.11 * Math.cos(yr * 0.71 + m * 2.3); // ENSO-like global wobble
  const n1 = forced ? 0 : noiseAt(m, 1, yr, x, y);
  const t = (G * tempPattern(lat, land)) / tNorm(ctx) + (0.45 + 0.75 * land + 0.6 * (Math.abs(lat) / 90)) * n1 + gNoise;
  switch (v) {
    case "temperature": return t;
    case "ocean": return land > 0.5 ? NaN : G * 0.72 * (1 + 0.45 * (Math.abs(lat) / 90)) + 0.18 * n1 + gNoise * 1.4;
    case "sealevel": return land > 0.5 ? NaN : globalSeaLevel(yr, s, m) * (1 + 0.22 * Math.sin(lonOf(x) * DEG * 2 + lat * DEG * 3) + (0.1 * Math.sign(lat) * Math.abs(lat)) / 90);
  }
  const n2 = forced ? 0 : noiseAt(m, 2, yr, x, y), p = G * precipPattern(lat) + 6 * n2;
  if (v === "precipitation") return p;
  if (v === "drought") return land > 0.3 ? 0.32 * t - 0.11 * p : NaN;
  return land > 0.3 && Math.abs(lat) < 72 ? Math.max(0, fireBase(lat) + 6.5 * t - 0.45 * p + 3 * n2) : NaN; // wildfire
}

/** One field for one member and an integer year. */
export function field(v: Variable, year: number, s: Scenario, member: number, ctx: Context, forced = false): Grid {
  const g = new Float32Array(NX * NY);
  for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) g[y * NX + x] = cellValue(v, year, s, member, x, y, ctx, forced);
  return g;
}

/** Point value by land/sea-aware bilinear interpolation of the four surrounding cells (the downscaling interface). */
export function pointValue(v: Variable, year: number, s: Scenario, member: number, lon: number, lat: number, ctx: Context): number {
  return downscale((x, y) => cellValue(v, year, s, member, x, y, ctx), lon, lat);
}

/** Continuous time: linear interpolation between the two neighbouring integer years. */
export function fieldAt(v: Variable, year: number, s: Scenario, member: number, ctx: Context): Grid {
  const y0 = Math.floor(year), f = year - y0;
  const a = field(v, y0, s, member, ctx);
  if (f < 1e-9 || y0 >= YEAR1) return a;
  const b = field(v, y0 + 1, s, member, ctx);
  return lerpGrid(a, b, f);
}
export function lerpGrid(a: Grid, b: Grid, f: number): Grid {
  const o = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) o[i] = a[i] + (b[i] - a[i]) * f;
  return o;
}

export interface EnsembleStats { mean: Grid; p10: Grid; p90: Grid }
/** Ensemble mean and 10th/90th percentiles over the projection members (historical years: the single observed world). */
export function ensemble(v: Variable, year: number, s: Scenario, ctx: Context): EnsembleStats {
  if (year <= HIST_END) { const g = fieldAt(v, year, s, 0, ctx); return { mean: g, p10: g, p90: g }; }
  const ms = Array.from({ length: MEMBERS }, (_, k) => fieldAt(v, year, s, k + 1, ctx));
  const mean = new Float32Array(NX * NY), p10 = new Float32Array(NX * NY), p90 = new Float32Array(NX * NY), buf = new Float64Array(MEMBERS);
  for (let i = 0; i < mean.length; i++) {
    let sum = 0;
    for (let k = 0; k < MEMBERS; k++) { buf[k] = ms[k][i]; sum += buf[k]; }
    mean[i] = sum / MEMBERS;
    if (Number.isNaN(mean[i])) { p10[i] = p90[i] = NaN; continue; }
    buf.sort();
    p10[i] = quantile(buf, 0.1); p90[i] = quantile(buf, 0.9);
  }
  return { mean, p10, p90 };
}
export function quantile(sorted: ArrayLike<number>, q: number) {
  const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** Near-surface wind (m/s), climatological: trades, westerlies, polar easterlies, a meridional Hadley component and stationary waves. */
export function wind(): { u: Grid; v: Grid } {
  const u = new Float32Array(NX * NY), v = new Float32Array(NX * NY);
  for (let y = 0; y < NY; y++) {
    const lat = latOf(y), a = Math.abs(lat), sg = Math.sign(lat) || 1;
    const zonal = a < 30 ? -6.5 * Math.sin((a / 30) * Math.PI) : a < 62 ? 9.5 * Math.sin(((a - 30) / 32) * Math.PI) : -3.5 * Math.sin(((a - 62) / 28) * Math.PI);
    const merid = a < 30 ? -2.2 * sg * Math.sin((a / 30) * Math.PI) : a < 60 ? 1.2 * sg * Math.sin(((a - 30) / 30) * Math.PI) : 0;
    for (let x = 0; x < NX; x++) {
      const lon = lonOf(x) * DEG;
      u[y * NX + x] = zonal + 2.2 * Math.cos(3 * lon + lat * DEG * 2) * Math.cos(lat * DEG);
      v[y * NX + x] = merid + 2.0 * Math.sin(3 * lon + lat * DEG * 2) * Math.cos(lat * DEG);
    }
  }
  return { u, v };
}

/** Ocean surface currents (m/s): idealised subtropical and subpolar gyres from a stream function, zero over land. */
export function currents(ctx: Context): { u: Grid; v: Grid } {
  const u = new Float32Array(NX * NY), v = new Float32Array(NX * NY);
  const psi = (lon: number, lat: number) => {
    const a = Math.abs(lat), band = a < 45 ? Math.sin((a / 45) * Math.PI) : -0.6 * Math.sin(((a - 45) / 25) * Math.PI) * (a < 70 ? 1 : 0);
    return (lat >= 0 ? 1 : -1) * band * (0.6 + 0.4 * Math.cos(2 * lon * DEG)) ;
  };
  const h = 1.25;
  for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) {
    const i = y * NX + x;
    if (ctx.land[i] > 0.35) continue;
    const lon = lonOf(x), lat = latOf(y), c = Math.max(0.2, Math.cos(lat * DEG));
    u[i] = -0.55 * (psi(lon, lat + h) - psi(lon, lat - h)) / (2 * h) * 20;
    v[i] = (0.55 * (psi(lon + h, lat) - psi(lon - h, lat)) / (2 * h) / c) * 20;
  }
  return { u, v };
}
