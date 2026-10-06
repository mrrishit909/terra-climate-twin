// Fixture generator: land mask from Natural Earth, coastlines around each demo city, and the full risk pipeline (synthetic
// observed record, separately calibrated hazard models, held-out backtests, projections with intervals) written to data/fixtures.
// node data/simulators/generate.ts   (deterministic)
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { CITIES, HAZARDS, NX, NY, areaMean, buildRisk, rasterizeLand, type Polygon } from "../../packages/domain/src/index.ts";

const src = new URL("../sources/", import.meta.url), out = new URL("../fixtures/", import.meta.url);
mkdirSync(out, { recursive: true });
const t0 = Date.now();
const polys = (f: string): Polygon[] => JSON.parse(readFileSync(new URL(f, src), "utf8")).features.flatMap((x: { geometry: { type: string; coordinates: Polygon | Polygon[] } }) => (x.geometry.type === "Polygon" ? [x.geometry.coordinates] : x.geometry.coordinates));
const land = rasterizeLand(polys("ne_110m_land.geojson"));
const ctx = { land };

// coastlines for the regional view: 50 m land outlines cut into polylines inside a window around each city, thinned to ~0.04 degrees
const p50 = polys("ne_50m_land.geojson");
const coast: Record<string, number[][][]> = {};
for (const c of CITIES) {
  const w = [c.lon - 12, c.lat - 8, c.lon + 12, c.lat + 8];
  coast[c.id] = [];
  for (const p of p50) for (const ring of p) {
    let line: number[][] = [];
    const flush = () => { if (line.length > 1) coast[c.id].push(line); line = []; };
    for (const [x, y] of ring) {
      if (x < w[0] || x > w[2] || y < w[1] || y > w[3]) { flush(); continue; }
      const l = line.at(-1);
      if (!l || Math.hypot(x - l[0], y - l[1]) > 0.04) line.push([+x.toFixed(3), +y.toFixed(3)]);
    }
    flush();
  }
}

const risk = buildRisk(ctx);
const r2 = (x: number) => (Number.isFinite(x) ? +x.toFixed(3) : null);
const cities = CITIES.map((c) => ({
  ...c,
  record: risk.records.get(c.id)!.map((r) => ({ year: r.year, t: r2(r.x.t), p: r2(r.x.p), d: r2(r.x.d), sl: r2(r.x.sl), fwi: r2(r.x.fwi), obs: Object.fromEntries(HAZARDS.map((h) => [h, r2(r.obs[h])])) })),
  fits: risk.fits[c.id],
  projections: risk.projections[c.id].map((p) => ({ ...p, mean: r2(p.mean), low: r2(p.low), high: r2(p.high), baseline: r2(p.baseline), truth: r2(p.truth) })),
}));
// structural check reported with the data: how often the projection interval contains the hidden truth
const truthCoverage = Object.fromEntries(HAZARDS.map((h) => {
  const ps = Object.values(risk.projections).flat().filter((p) => p.hazard === h);
  return [h, { inside: ps.filter((p) => p.truth >= p.low && p.truth <= p.high).length, of: ps.length }];
}));
const checks = {
  grid: `${NX}x${NY}`, landFraction: +areaMean(land).toFixed(3), cities: CITIES.length, recordsPerCity: risk.records.get("miami")!.length,
  everyCityOnACoast: CITIES.every((c) => coast[c.id].length > 0),
  noMissingDrivers: [...risk.records.values()].every((rs) => rs.every((r) => Object.values(r.x).every(Number.isFinite))),
  backtests: risk.backtests.map((b) => ({ ...b, skill: +b.skill.toFixed(3), maeModel: +b.maeModel.toFixed(3), maeClimatology: +b.maeClimatology.toFixed(3), coverage80: +b.coverage80.toFixed(3), bias: +b.bias.toFixed(3) })),
  truthCoverage,
};
if (!checks.everyCityOnACoast || !checks.noMissingDrivers) throw new Error("quality checks failed " + JSON.stringify(checks));
const files: Record<string, unknown> = {
  "land.json": { nx: NX, ny: NY, rowOrder: "south-to-north", land: Array.from(land, (v) => Math.round(v * 16)) },
  "coast.json": coast,
  "cities.json": { version: "terra-v1", cities, backtests: checks.backtests, truthCoverage },
};
const sha: Record<string, string> = {};
for (const [n, body] of Object.entries(files)) { const s = JSON.stringify(body); writeFileSync(new URL(n, out), s); sha[n] = createHash("sha256").update(s).digest("hex"); }
writeFileSync(new URL("provenance.json", out), JSON.stringify({
  datasets: [
    { name: "Natural Earth land polygons 1:110m and 1:50m", provider: "Natural Earth (naturalearthdata.com), via github.com/nvkelso/natural-earth-vector at ca96624a", license: "public domain", files: ["data/sources/ne_110m_land.geojson", "data/sources/ne_50m_land.geojson"], use: "land mask and coastlines only" },
    { name: "synthetic climate cubes (temperature, ocean, precipitation, drought, wildfire weather, sea level; 1950-2100; 3 scenarios x 10 members)", provider: "synthetic: packages/domain/src/climate.ts (computed on demand, not stored)", license: "MIT", transformationVersion: "climate-v1" },
    { name: "synthetic observed hazard record, fits, backtests, projections", provider: "synthetic: packages/domain/src/hazards.ts", license: "MIT", transformationVersion: "terra-v1", sha256: sha["cities.json"] },
    { name: "city coordinates", provider: "public geography; every climate value attached to them is synthetic", license: "facts" },
  ],
  qualityChecks: checks,
  sha256: sha,
  generatedInMs: Date.now() - t0,
}, null, 1));
console.log(JSON.stringify({ ms: Date.now() - t0, landFraction: checks.landFraction, backtests: checks.backtests.map((b) => [b.hazard, b.skill, b.coverage80]), truthCoverage }));
