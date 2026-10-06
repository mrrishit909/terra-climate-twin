// Hazard risk models, one per hazard, each calibrated separately on the synthetic observed record (1950-2004), backtested on
// held-out years (2005-2024), then applied to the projection ensemble with intervals. The observations come from hidden "true"
// response functions that the models never see; the truth is used only to judge them, including against the future.
import { CITIES, type City } from "./cities.ts";
import { HIST_END, MEMBERS, YEAR0, pointValue, quantile, type Context, type Scenario } from "./climate.ts";
import { mulberry32, rng } from "./rng.ts";

export const HAZARDS = ["heat", "flood", "wildfire", "drought"] as const;
export type Hazard = (typeof HAZARDS)[number];
export const HAZARD_UNIT: Record<Hazard, string> = { heat: "days above the local 1951–1980 95th percentile per year", flood: "coastal flood days per year", wildfire: "% of hinterland burned per year", drought: "drought months per year" };
export const TRAIN = [1950, 2004] as const, TEST = [2005, 2024] as const, BASELINE = [1991, 2020] as const;
export const HORIZONS = [2030, 2050, 2070, 2090] as const; // each = mean of the 20 years centred on it

export interface Drivers { t: number; p: number; d: number; sl: number; fwi: number }
export function drivers(c: City, year: number, s: Scenario, member: number, ctx: Context): Drivers {
  const v = (k: Parameters<typeof pointValue>[0]) => pointValue(k, year, s, member, c.lon, c.lat, ctx);
  return { t: v("temperature"), p: v("precipitation"), d: v("drought"), sl: v("sealevel"), fwi: v("wildfire") };
}

// ---------- hidden truth ----------
interface CityTruth { heat0: number; flood0: number; ba0: number; fwi0: number; dr0: number }
export function cityTruth(c: City): CityTruth {
  const r = rng(Math.round((c.lon + 200) * 1000 + c.lat * 7));
  const a = Math.abs(c.lat);
  return {
    heat0: 18.25 * Math.exp(r.normal(0, 0.1)), // 5% of days by construction of the threshold
    flood0: Math.exp(r.normal(0.2, 0.6)),
    ba0: (0.08 + 1.2 * Math.exp(-(((a - 33) / 9) ** 2))) * Math.exp(r.normal(0, 0.4)),
    fwi0: 18 + 30 * Math.exp(-(((a - 28) / 10) ** 2)) + 14 * Math.exp(-(((a - 60) / 8) ** 2)),
    dr0: -2.3 + r.normal(0, 0.4),
  };
}
/** True expected hazard given drivers. Heat has curvature the fitted model does not have; that is deliberate. */
export function trueMean(h: Hazard, tr: CityTruth, x: Drivers): number {
  switch (h) {
    case "heat": return Math.min(365, tr.heat0 * Math.exp(0.5 * x.t + 0.07 * x.t * x.t));
    case "flood": return Math.min(365, tr.flood0 * Math.exp(0.058 * x.sl));
    case "wildfire": return Math.min(100, tr.ba0 * Math.exp(0.06 * ((Number.isFinite(x.fwi) ? x.fwi : tr.fwi0) - tr.fwi0) + 0.55 ** 2 / 2));
    case "drought": return 12 / (1 + Math.exp(-(tr.dr0 + 1.25 * (Number.isFinite(x.d) ? x.d : 0))));
  }
}
function drawObservation(h: Hazard, mean: number, u: () => number): number {
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(6.283185 * u());
  const poisson = (l: number) => { if (l > 60) return Math.max(0, Math.round(l + Math.sqrt(l) * normal())); let k = 0, p = 1; const L = Math.exp(-l); do { k++; p *= u(); } while (p > L); return k - 1; };
  if (h === "heat") { const k = 8, g = gamma(k, u, normal) / k; return Math.min(365, poisson(mean * g)); } // overdispersed counts
  if (h === "flood") return poisson(mean);
  if (h === "wildfire") return Math.min(100, Math.exp(Math.log(mean) - 0.55 ** 2 / 2 + 0.55 * normal()));
  let n = 0; const p = mean / 12; for (let i = 0; i < 12; i++) if (u() < p) n++; return n;
}
function gammaAny(k: number, u: () => number, normal: () => number) { return k >= 1 ? gamma(k, u, normal) : gamma(k + 1, u, normal) * u() ** (1 / k); }
function gamma(k: number, u: () => number, normal: () => number) { // Marsaglia-Tsang, k >= 1
  const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) { const z = normal(), v = (1 + c * z) ** 3; if (v > 0 && Math.log(u()) < 0.5 * z * z + d - d * v + d * Math.log(v)) return d * v; }
}

export interface Record_ { year: number; x: Drivers; obs: Record<Hazard, number> }
/** The synthetic observed record for a city, 1950-2024 (member 0 drivers + truth + noise). */
export function observedRecord(c: City, ctx: Context): Record_[] {
  const tr = cityTruth(c), u = mulberry32(Math.round(c.lon * 1e3 + c.lat * 1e5) >>> 0);
  const out: Record_[] = [];
  for (let y = YEAR0; y <= HIST_END; y++) {
    const x = drivers(c, y, "middle", 0, ctx);
    const obs = Object.fromEntries(HAZARDS.map((h) => [h, drawObservation(h, trueMean(h, tr, x), u)])) as Record<Hazard, number>;
    out.push({ year: y, x, obs });
  }
  return out;
}

// ---------- models ----------
export interface Fit { hazard: Hazard; family: "poisson" | "lognormal" | "binomial"; a: number; b: number; cov: [[number, number], [number, number]]; dispersion: number; driver: keyof Drivers }
const DRIVER: Record<Hazard, keyof Drivers> = { heat: "t", flood: "sl", wildfire: "fwi", drought: "d" };
const FAMILY: Record<Hazard, Fit["family"]> = { heat: "poisson", flood: "poisson", wildfire: "lognormal", drought: "binomial" };

function inv2(m: number[][]): [[number, number], [number, number]] { const det = m[0][0] * m[1][1] - m[0][1] * m[1][0]; return [[m[1][1] / det, -m[0][1] / det], [-m[1][0] / det, m[0][0] / det]]; }

/** Two-parameter GLM by iteratively reweighted least squares (Poisson log link, binomial logit with 12 trials) or OLS on logs. */
export function fit(h: Hazard, xs: number[], ys: number[]): Fit {
  const fam = FAMILY[h], n = xs.length;
  if (fam === "lognormal") {
    const ly = ys.map((y) => Math.log(Math.max(y, 1e-4)));
    const mx = xs.reduce((s, v) => s + v, 0) / n, my = ly.reduce((s, v) => s + v, 0) / n;
    let sxx = 0, sxy = 0;
    for (let i = 0; i < n; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ly[i] - my); }
    const b = sxy / sxx, a = my - b * mx;
    const s2 = ly.reduce((s, y, i) => s + (y - a - b * xs[i]) ** 2, 0) / (n - 2);
    const cov = inv2([[n, xs.reduce((s, v) => s + v, 0)], [xs.reduce((s, v) => s + v, 0), xs.reduce((s, v) => s + v * v, 0)]]).map((r) => r.map((v) => v * s2)) as Fit["cov"];
    return { hazard: h, family: fam, a, b, cov, dispersion: Math.sqrt(s2), driver: DRIVER[h] };
  }
  let a = fam === "poisson" ? Math.log(Math.max(0.1, ys.reduce((s, v) => s + v, 0) / n)) : 0, b = 0;
  let XtWX: number[][] = [[1, 0], [0, 1]];
  for (let it = 0; it < 50; it++) {
    XtWX = [[0, 0], [0, 0]]; const XtWz = [0, 0];
    for (let i = 0; i < n; i++) {
      const eta = a + b * xs[i];
      let mu: number, w: number, z: number;
      if (fam === "poisson") { mu = Math.exp(eta); w = mu; z = eta + (ys[i] - mu) / mu; }
      else { const p = 1 / (1 + Math.exp(-eta)); mu = 12 * p; w = 12 * p * (1 - p); z = eta + (ys[i] - mu) / Math.max(w, 1e-9); }
      XtWX[0][0] += w; XtWX[0][1] += w * xs[i]; XtWX[1][1] += w * xs[i] * xs[i]; XtWz[0] += w * z; XtWz[1] += w * xs[i] * z;
    }
    XtWX[1][0] = XtWX[0][1];
    const I = inv2(XtWX), na = I[0][0] * XtWz[0] + I[0][1] * XtWz[1], nb = I[1][0] * XtWz[0] + I[1][1] * XtWz[1];
    const done = Math.abs(na - a) + Math.abs(nb - b) < 1e-10;
    a = na; b = nb;
    if (done) break;
  }
  // Pearson dispersion (quasi-likelihood): >1 means more spread than the family assumes
  let chi = 0;
  for (let i = 0; i < n; i++) { const m = predictMean({ hazard: h, family: fam, a, b, cov: [[0, 0], [0, 0]], dispersion: 1, driver: DRIVER[h] }, xs[i]); chi += (ys[i] - m) ** 2 / Math.max(fam === "poisson" ? m : m * (1 - m / 12), 1e-9); }
  const disp = Math.max(1, chi / (n - 2));
  const cov = inv2(XtWX).map((r) => r.map((v) => v * disp)) as Fit["cov"];
  return { hazard: h, family: fam, a, b, cov, dispersion: disp, driver: DRIVER[h] };
}
export function predictMean(f: Fit, x: number, a = f.a, b = f.b): number {
  if (!Number.isFinite(x)) x = 0;
  const eta = a + b * x;
  if (f.family === "poisson") return Math.min(365, Math.exp(eta));
  if (f.family === "binomial") return 12 / (1 + Math.exp(-eta));
  return Math.min(100, Math.exp(eta + f.dispersion ** 2 / 2));
}
/** Draw one predicted observation (for predictive intervals): parameter draw + family noise. */
function predictiveDraw(f: Fit, x: number, u: () => number): number {
  const z = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(6.283185 * u());
  const l = Math.sqrt(f.cov[0][0]), l21 = f.cov[1][0] / l, l22 = Math.sqrt(Math.max(0, f.cov[1][1] - l21 * l21));
  const z1 = z(), z2 = z(), a = f.a + l * z1, b = f.b + l21 * z1 + l22 * z2;
  const m = predictMean(f, x, a, b);
  if (f.family === "lognormal") return Math.min(100, Math.exp(Math.log(m) - f.dispersion ** 2 / 2 + f.dispersion * z()));
  if (f.family === "binomial") { let k = 0; const p = m / 12; for (let i = 0; i < 12; i++) if (u() < p) k++; return k; }
  // quasi-Poisson as a negative binomial: variance = dispersion x mean, i.e. gamma shape k = m / (dispersion - 1)
  const k = f.dispersion > 1.0001 ? m / (f.dispersion - 1) : Infinity;
  const lam = Number.isFinite(k) && k > 0 ? (m * gammaAny(k, u, z)) / k : m;
  if (lam > 60) return Math.max(0, Math.round(lam + Math.sqrt(lam) * z()));
  let c = 0, p = 1; const L = Math.exp(-lam); do { c++; p *= u(); } while (p > L); return c - 1;
}

export interface Backtest { hazard: Hazard; maeModel: number; maeClimatology: number; skill: number; coverage80: number; n: number; bias: number }
/** Fit on the training years, score on the held-out years against a climatology baseline (training-period mean per city). */
export function backtest(records: Map<string, Record_[]>, h: Hazard): { fits: Map<string, Fit>; result: Backtest } {
  const fits = new Map<string, Fit>();
  let em = 0, ec = 0, cov = 0, n = 0, bias = 0;
  const u = mulberry32(4242);
  for (const [id, rec] of records) {
    const tr = rec.filter((r) => r.year >= TRAIN[0] && r.year <= TRAIN[1]), te = rec.filter((r) => r.year >= TEST[0] && r.year <= TEST[1]);
    const f = fit(h, tr.map((r) => r.x[DRIVER[h]]), tr.map((r) => r.obs[h]));
    fits.set(id, f);
    const clim = tr.reduce((s, r) => s + r.obs[h], 0) / tr.length;
    for (const r of te) {
      const pm = predictMean(f, r.x[DRIVER[h]]);
      em += Math.abs(pm - r.obs[h]); ec += Math.abs(clim - r.obs[h]); bias += pm - r.obs[h]; n++;
      const draws = Array.from({ length: 400 }, () => predictiveDraw(f, r.x[DRIVER[h]], u)).sort((a, b) => a - b);
      if (r.obs[h] >= quantile(draws, 0.1) && r.obs[h] <= quantile(draws, 0.9)) cov++;
    }
  }
  return { fits, result: { hazard: h, maeModel: em / n, maeClimatology: ec / n, skill: 1 - em / ec, coverage80: cov / n, n, bias: bias / n } };
}

export interface Projection { hazard: Hazard; horizon: number; scenario: Scenario; mean: number; low: number; high: number; baseline: number; truth: number; score: number; scoreLow: number; scoreHigh: number }
/** Score 0-100: 50 = the 1991-2020 level, 67 = doubled, 80 = four times; low/high from the projection interval. */
export const score = (value: number, baseline: number) => Math.round((100 * (value / Math.max(baseline, 1e-6))) / (1 + value / Math.max(baseline, 1e-6)));

/** 20-year window means per member, model applied with parameter uncertainty; interval = 10th-90th percentile over members x draws. */
export function project(c: City, f: Fit, horizon: number, s: Scenario, ctx: Context, baseline: number): Projection {
  const u = mulberry32(Math.round(horizon * 13 + c.lat * 1e3) >>> 0);
  const tr = cityTruth(c);
  const vals: number[] = [];
  let truth = 0, mean = 0;
  const l = Math.sqrt(f.cov[0][0]), l21 = f.cov[1][0] / l, l22 = Math.sqrt(Math.max(0, f.cov[1][1] - l21 * l21));
  for (let m = 1; m <= MEMBERS; m++) {
    const years = Array.from({ length: 20 }, (_, k) => horizon - 10 + k);
    const xs = years.map((y) => drivers(c, y, s, m, ctx));
    const xm = xs.map((x) => x[f.driver]);
    truth += xs.reduce((sum, x) => sum + trueMean(f.hazard, tr, x), 0) / 20;
    mean += xm.reduce((sum, x) => sum + predictMean(f, x), 0) / 20;
    for (let d = 0; d < 20; d++) {
      const zz = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(6.283185 * u());
      const z1 = zz(), z2 = zz(), a = f.a + l * z1, b = f.b + l21 * z1 + l22 * z2;
      vals.push(xm.reduce((sum, x) => sum + predictMean(f, x, a, b), 0) / 20);
    }
  }
  vals.sort((a, b) => a - b);
  const p = { mean: mean / MEMBERS, low: quantile(vals, 0.1), high: quantile(vals, 0.9), truth: truth / MEMBERS };
  return { hazard: f.hazard, horizon, scenario: s, ...p, baseline, score: score(p.mean, baseline), scoreLow: score(p.low, baseline), scoreHigh: score(p.high, baseline) };
}

/** Everything the fixtures need: records, fits, backtests and the projection table for every city, hazard, horizon and scenario. */
export function buildRisk(ctx: Context, cities = CITIES) {
  const records = new Map(cities.map((c) => [c.id, observedRecord(c, ctx)]));
  const out = { backtests: [] as Backtest[], fits: {} as Record<string, Record<Hazard, Fit>>, projections: {} as Record<string, Projection[]> };
  for (const c of cities) out.fits[c.id] = {} as Record<Hazard, Fit>, out.projections[c.id] = [];
  for (const h of HAZARDS) {
    const bt = backtest(records, h);
    out.backtests.push(bt.result);
    for (const c of cities) {
      const f = bt.fits.get(c.id)!;
      out.fits[c.id][h] = f;
      const base = records.get(c.id)!.filter((r) => r.year >= BASELINE[0] && r.year <= BASELINE[1]);
      const baseline = base.reduce((s, r) => s + predictMean(f, r.x[f.driver]), 0) / base.length;
      for (const s of ["low", "middle", "high"] as Scenario[]) for (const hz of HORIZONS) out.projections[c.id].push(project(c, f, hz, s, ctx, baseline));
    }
  }
  return { ...out, records };
}
