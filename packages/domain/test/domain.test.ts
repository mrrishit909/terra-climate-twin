import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  NX, NY, TILE, idx, latOf, lonOf, sample, downscale, areaMean, haversineKm, inPolygon, rasterizeLand, tileBounds, lonLatToPixel, pixelToLonLat, renderTile,
  field, fieldAt, ensemble, globalWarming, globalSeaLevel, pointValue, lerpGrid, quantile, wind, currents, SCENARIOS, HIST_END, YEAR0, YEAR1,
  fit, predictMean, backtest, observedRecord, project, score, trueMean, cityTruth, buildRisk, CITIES, HAZARDS,
  anomalies, anomalyRegions, baseline, riskSummaryHtml, rng, type Polygon, type Hazard,
} from "../src/index.ts";

const L = JSON.parse(readFileSync(new URL("../../../data/fixtures/land.json", import.meta.url), "utf8"));
const ctx = { land: Float32Array.from(L.land, (v: number) => v / 16) };
const fx = JSON.parse(readFileSync(new URL("../../../data/fixtures/cities.json", import.meta.url), "utf8"));

describe("grid, sampling and geodesy", () => {
  it("indexes, wraps and samples bilinearly", () => {
    const g = new Float32Array(NX * NY);
    for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) g[idx(x, y)] = lonOf(x) + 2 * latOf(y);
    expect(idx(-1, 0)).toBe(NX - 1);
    expect(sample(g, 10, 20)).toBeCloseTo(10 + 40, 3);
    expect(sample(g, lonOf(5), latOf(7))).toBeCloseTo(g[idx(5, 7)], 4);
    const c = new Float32Array(NX * NY).fill(3);
    expect(sample(c, 179.9, 89.9)).toBeCloseTo(3, 6);
    expect(areaMean(c)).toBeCloseTo(3, 6);
    expect(haversineKm(-74.01, 40.71, -0.13, 51.51)).toBeGreaterThan(5540);
    expect(haversineKm(-74.01, 40.71, -0.13, 51.51)).toBeLessThan(5600);
  });
  it("downscaling ignores undefined corners and falls back to the nearest defined cell", () => {
    expect(downscale((x) => (x % 2 ? NaN : 4), 0.1, 0.1)).toBe(4);
    expect(downscale((x, y) => (x === 75 && y === 37 ? 9 : NaN), lonOf(73), latOf(37))).toBe(9);
    expect(downscale(() => NaN, 0, 0)).toBeNaN();
  });
  it("polygons and the land mask", () => {
    const sq: Polygon = [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]];
    expect(inPolygon(sq, 2, 2)).toBe(true);
    expect(inPolygon(sq, 5, 5)).toBe(false); // hole
    expect(inPolygon(sq, 11, 5)).toBe(false);
    const box = rasterizeLand([[[[-10, -10], [10, -10], [10, 10], [-10, 10], [-10, -10]]]]);
    expect(box[idx(Math.floor((0 + 180) / 2.5), Math.floor((0 + 90) / 2.5))]).toBe(1);
    expect(box[idx(0, 0)]).toBe(0);
    expect(areaMean(ctx.land)).toBeGreaterThan(0.27); // Earth is ~29% land
    expect(areaMean(ctx.land)).toBeLessThan(0.31);
    expect(ctx.land[idx(Math.floor((-60 + 180) / 2.5), Math.floor((-12 + 90) / 2.5))]).toBe(1); // Amazon
    expect(ctx.land[idx(Math.floor((-150 + 180) / 2.5), Math.floor((0 + 90) / 2.5))]).toBe(0); // Pacific
  });
});

describe("Web Mercator tiles and reprojection", () => {
  it("tile bounds follow the XYZ scheme", () => {
    const [w, s, e, n] = tileBounds(0, 0, 0);
    expect([w, e]).toEqual([-180, 180]);
    expect(n).toBeCloseTo(85.0511, 4); expect(s).toBeCloseTo(-85.0511, 4);
    const ne = tileBounds(1, 1, 0);
    expect(ne[0]).toBe(0); expect(ne[1]).toBeCloseTo(0, 9); expect(ne[2]).toBe(180);
    expect(tileBounds(3, 4, 2)[3]).toBeCloseTo(tileBounds(3, 4, 1)[1], 9); // neighbours share edges
  });
  it("pixel <-> lon/lat round trips (property test)", () => {
    const r = rng(5);
    for (let i = 0; i < 500; i++) {
      const lon = r.range(-179.9, 179.9), lat = r.range(-85, 85), z = r.int(0, 10);
      const [px, py] = lonLatToPixel(lon, lat, z), [lo, la] = pixelToLonLat(px, py, z);
      expect(lo).toBeCloseTo(lon, 8); expect(la).toBeCloseTo(lat, 8);
    }
    expect(lonLatToPixel(0, 0, 0)).toEqual([TILE / 2, TILE / 2]);
  });
  it("a tile pixel holds the grid value at that pixel's centre", () => {
    const g = field("temperature", 2024, "middle", 0, ctx);
    const t = renderTile(g, 2, 1, 1, 64);
    for (const [i, j] of [[0, 0], [10, 50], [63, 63], [31, 2]]) {
      const [lon, lat] = pixelToLonLat((64 + i + 0.5) * 4, (64 + j + 0.5) * 4, 2);
      expect(t[j * 64 + i]).toBeCloseTo(sample(g, lon, lat), 5);
    }
    expect(() => renderTile(g, 2, 4, 0)).toThrow(RangeError);
    expect(() => renderTile(g, 13, 0, 0)).toThrow(RangeError);
  });
});

describe("synthetic climate cubes", () => {
  it("are deterministic, share one observed past, and diverge per member after it", () => {
    const a = field("temperature", 2000, "high", 3, ctx), b = field("temperature", 2000, "low", 7, ctx);
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(field("temperature", 2050, "middle", 1, ctx)[500]).not.toBe(field("temperature", 2050, "middle", 2, ctx)[500]);
    expect(field("temperature", 2050, "middle", 1, ctx)[500]).toBe(field("temperature", 2050, "middle", 1, ctx)[500]);
  });
  it("ensemble-mean warming follows each scenario's global trajectory, with spread", () => {
    for (const s of SCENARIOS) {
      const e = ensemble("temperature", 2090, s, ctx);
      expect(Math.abs(areaMean(e.mean) - globalWarming(2090, s))).toBeLessThan(0.15);
      expect(areaMean(e.p90)).toBeGreaterThan(areaMean(e.p10));
    }
    expect(globalWarming(2100, "high")).toBeGreaterThan(globalWarming(2100, "middle"));
    expect(globalWarming(2100, "middle")).toBeGreaterThan(globalWarming(2100, "low"));
    expect(globalWarming(YEAR0, "low")).toBeCloseTo(0, 6);
    const land = Uint8Array.from(ctx.land, (v) => (v > 0.5 ? 1 : 0)), ocean = Uint8Array.from(ctx.land, (v) => (v < 0.5 ? 1 : 0));
    const e = ensemble("temperature", 2090, "middle", ctx);
    expect(areaMean(e.mean, land)).toBeGreaterThan(areaMean(e.mean, ocean)); // land warms faster
    const h = ensemble("temperature", HIST_END, "middle", ctx);
    expect(h.p10).toBe(h.p90);
  });
  it("defines each variable where it exists, with a skewed sea-level tail in the high scenario", () => {
    const oc = field("ocean", 2030, "middle", 1, ctx), wf = field("wildfire", 2030, "middle", 1, ctx);
    for (let i = 0; i < oc.length; i++) { if (ctx.land[i] > 0.5) expect(oc[i]).toBeNaN(); if (ctx.land[i] < 0.3) expect(wf[i]).toBeNaN(); }
    const spread = (s: "low" | "high") => { const v = Array.from({ length: 10 }, (_, k) => globalSeaLevel(2100, s, k + 1)).sort((a, b) => a - b); return v[9] - v[0]; };
    expect(spread("high")).toBeGreaterThan(spread("low"));
    expect(globalSeaLevel(HIST_END, "high", 4)).toBe(globalSeaLevel(HIST_END, "low", 2));
    expect(Number.isFinite(pointValue("sealevel", 2050, "middle", 1, -80.19, 25.76, ctx))).toBe(true);
    const w = wind(), cu = currents(ctx);
    expect(w.u[idx(10, Math.floor((45 + 90) / 2.5))]).toBeGreaterThan(0); // westerlies
    expect(w.u[idx(10, Math.floor((15 + 90) / 2.5))]).toBeLessThan(0); // trades
    expect(cu.u.some((v) => v !== 0)).toBe(true);
    for (let i = 0; i < cu.u.length; i++) if (ctx.land[i] > 0.35) expect(cu.u[i]).toBe(0);
  });
  it("continuous time: interpolation hits the integer years and stays between them, monotonically (property test)", () => {
    const r = rng(11);
    for (let k = 0; k < 40; k++) {
      const y0 = r.int(YEAR0, YEAR1 - 1), s = SCENARIOS[r.int(0, 2)], m = r.int(1, 10);
      const a = field("temperature", y0, s, m, ctx), b = field("temperature", y0 + 1, s, m, ctx);
      expect(Array.from(fieldAt("temperature", y0, s, m, ctx))).toEqual(Array.from(a));
      const f1 = r.u(), f2 = Math.min(1, f1 + r.u() * (1 - f1));
      const g1 = fieldAt("temperature", y0 + f1, s, m, ctx), g2 = fieldAt("temperature", y0 + f2, s, m, ctx);
      for (const i of [0, 777, 5000, NX * NY - 1]) {
        expect(g1[i]).toBeGreaterThanOrEqual(Math.min(a[i], b[i]) - 1e-5);
        expect(g1[i]).toBeLessThanOrEqual(Math.max(a[i], b[i]) + 1e-5);
        expect(Math.sign(g2[i] - g1[i]) * Math.sign(b[i] - a[i])).toBeGreaterThanOrEqual(0);
      }
    }
    expect(Array.from(lerpGrid(Float32Array.of(0, 10), Float32Array.of(10, 0), 0.25))).toEqual([2.5, 7.5]);
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(Array.from(fieldAt("temperature", YEAR1, "high", 1, ctx))).toEqual(Array.from(field("temperature", YEAR1, "high", 1, ctx)));
  });
});

describe("hazard models", () => {
  it("recover known coefficients on simulated data, per family", () => {
    const r = rng(3), xs = Array.from({ length: 4000 }, () => r.range(-1, 3));
    const pois = (l: number) => { let k = 0, p = 1; const L0 = Math.exp(-l); do { k++; p *= r.u(); } while (p > L0); return k - 1; };
    const fp = fit("flood", xs, xs.map((x) => pois(Math.exp(0.5 + 0.4 * x))));
    expect(fp.a).toBeCloseTo(0.5, 1); expect(fp.b).toBeCloseTo(0.4, 1); expect(fp.dispersion).toBeLessThan(1.15);
    const fb = fit("drought", xs, xs.map((x) => { const p = 1 / (1 + Math.exp(-(-1 + 0.8 * x))); let n = 0; for (let i = 0; i < 12; i++) if (r.u() < p) n++; return n; }));
    expect(fb.a).toBeCloseTo(-1, 1); expect(fb.b).toBeCloseTo(0.8, 1);
    const fl = fit("wildfire", xs, xs.map((x) => Math.exp(0.2 + 0.3 * x + r.normal(0, 0.5))));
    expect(fl.b).toBeCloseTo(0.3, 1); expect(fl.dispersion).toBeCloseTo(0.5, 1);
    expect(predictMean(fl, NaN)).toBeCloseTo(Math.exp(fl.a + fl.dispersion ** 2 / 2), 9);
    const over = fit("heat", xs, xs.map((x) => pois(Math.exp(1 + 0.3 * x) * Math.exp(r.normal(0, 0.6)))));
    expect(over.dispersion).toBeGreaterThan(1.5); // quasi-Poisson notices overdispersion
  });
  it("backtests on held-out years and projects with intervals", () => {
    const recs = new Map(CITIES.slice(0, 6).map((c) => [c.id, observedRecord(c, ctx)]));
    expect(recs.get("miami")!.length).toBe(HIST_END - YEAR0 + 1);
    for (const h of HAZARDS) {
      const { fits, result } = backtest(recs, h);
      expect(result.n).toBe(6 * 20);
      expect(result.coverage80).toBeGreaterThan(0.4);
      const c = CITIES[0], p = project(c, fits.get(c.id)!, 2050, "middle", ctx, 1);
      expect(p.low).toBeLessThanOrEqual(p.high);
      expect(p.mean).toBeGreaterThan(0);
    }
    expect(score(1, 1)).toBe(50); expect(score(2, 1)).toBe(67); expect(score(4, 1)).toBe(80);
    const tr = cityTruth(CITIES[0]);
    expect(trueMean("heat" as Hazard, tr, { t: 0, p: 0, d: 0, sl: 0, fwi: NaN })).toBeCloseTo(tr.heat0, 9);
    expect(trueMean("drought" as Hazard, tr, { t: 0, p: 0, d: NaN, sl: 0, fwi: NaN })).toBeLessThan(12);
  });
  it("the committed fixtures match the pipeline (reproducible) and report the structural miss", () => {
    const r = buildRisk(ctx, CITIES.slice(0, 2));
    const miami = fx.cities.find((c: { id: string }) => c.id === "miami");
    const p = r.projections.miami.find((x) => x.hazard === "flood" && x.horizon === 2050 && x.scenario === "high")!;
    const q = miami.projections.find((x: { hazard: string; horizon: number; scenario: string }) => x.hazard === "flood" && x.horizon === 2050 && x.scenario === "high");
    expect(q.mean).toBeCloseTo(p.mean, 2);
    expect(fx.truthCoverage.heat.inside).toBeLessThan(fx.truthCoverage.drought.inside); // heat's fitted shape is too gentle
  });
});

describe("anomalies and the summary", () => {
  it("finds a planted anomaly region and ranks by area", () => {
    const z = new Float32Array(NX * NY);
    for (let y = 40; y < 46; y++) for (let x = 0; x < 6; x++) z[idx(x - 2, y)] = 3; // straddles the date line
    z[idx(80, 10)] = -5;
    const rs = anomalyRegions(z, 2, 1);
    expect(rs[0].cells).toBe(36);
    expect(Math.abs(rs[0].centroid[0])).toBeGreaterThan(170);
    expect(rs.find((r) => r.sign === -1)!.cells).toBe(1);
    const b = baseline("temperature", ctx);
    expect(Math.min(...Array.from(b.sd))).toBeGreaterThan(0);
    const a = anomalies("temperature", 2010, "middle", ctx);
    expect(a.regions.length).toBeGreaterThan(0);
  });
  it("writes a watermarked one-page summary and escapes text", () => {
    const miami = fx.cities.find((c: { id: string }) => c.id === "miami");
    const html = riskSummaryHtml({ city: { ...CITIES[0], name: "Mia<mi" }, scenario: "high", horizon: 2050, projections: miami.projections, backtests: fx.backtests, generatedAt: "2026-10-06", scenarioVersion: "v1" });
    expect(html).toContain("SYNTHETIC DEMO DATA");
    expect(html).toContain("Mia&lt;mi");
    for (const h of HAZARDS) expect(html).toContain(`<th>${h}</th>`);
  });
});
