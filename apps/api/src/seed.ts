// Loads data/fixtures into PostGIS as the owner: datasets, city regions (60 km buffers), the observed record as region metrics,
// the three built-in scenario families with their risk rows, two demo tenants and their tokens. `--reset` truncates first.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { HAZARDS, SCENARIOS, UNITS, VARIABLES } from "../../../packages/domain/src/index.ts";
import { sha256 } from "./db.ts";

const uid = (s: string) => { const h = createHash("sha256").update(s).digest("hex"); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };
export const ORGS = [
  { id: uid("org:coastal"), slug: "coastal-insurer", name: "Coastal Mutual (demo)", plan: "professional" },
  { id: uid("org:planning"), slug: "city-planning", name: "Harbour City Planning (demo)", plan: "enterprise" },
] as const;
export const TOKENS = [
  { token: "coastal-analyst-demo", org: "coastal-insurer", role: "operator" },
  { token: "coastal-viewer-demo", org: "coastal-insurer", role: "viewer" },
  { token: "city-planner-demo", org: "city-planning", role: "operator" },
] as const;
export const datasetId = (v: string) => uid(`dataset:${v}`);
export const regionId = (slug: string) => uid(`region:${slug}`);
export const familyId = (s: string) => uid(`scenario:${s}`);
export const VERSION = "climate-v1+terra-v1";

export interface FixtureCity { id: string; name: string; country: string; lon: number; lat: number; record: { year: number; t: number; p: number; d: number; sl: number; fwi: number; obs: Record<string, number> }[]; projections: { hazard: string; horizon: number; scenario: string; mean: number; low: number; high: number; baseline: number; truth: number; score: number; scoreLow: number; scoreHigh: number }[] }
export const riskHash = (rows: unknown[]) => createHash("sha256").update(JSON.stringify(rows)).digest("hex");

export async function seed(url = process.env.OWNER_DATABASE_URL ?? "postgresql://terra:owner-dev-only@127.0.0.1:55450/terra", reset = false) {
  const fx = JSON.parse(readFileSync(new URL("../../../data/fixtures/cities.json", import.meta.url), "utf8")) as { cities: FixtureCity[] };
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  await c.query("BEGIN");
  if (reset) await c.query("TRUNCATE risk_scores, scenarios, region_metrics, regions, datasets, api_tokens, idempotency_keys, audit_log, client_telemetry, organizations CASCADE");
  if ((await c.query("SELECT count(*)::int n FROM regions")).rows[0].n > 0 && !reset) { await c.query("ROLLBACK"); await c.end(); console.log(JSON.stringify({ msg: "already seeded" })); return; }
  for (const o of ORGS) await c.query("INSERT INTO organizations (id, slug, name, plan) VALUES ($1,$2,$3,$4)", [o.id, o.slug, o.name, o.plan]);
  for (const t of TOKENS) await c.query("INSERT INTO api_tokens (token_sha256, organization_id, role, label) VALUES ($1,$2,$3,$4)", [sha256(t.token), ORGS.find((o) => o.slug === t.org)!.id, t.role, t.token]);
  for (const v of VARIABLES) await c.query("INSERT INTO datasets (id, name, variable, units, temporal_resolution, spatial_resolution, source, version, metadata) VALUES ($1,$2,$3,$4,'annual','2.5 degree','synthetic: packages/domain/src/climate.ts',$5,$6)",
    [datasetId(v), `synthetic ${v} cube 1950-2100`, v, UNITS[v], "climate-v1", { scenarios: SCENARIOS, members: 10, observedUntil: 2024 }]);
  for (const h of HAZARDS) await c.query("INSERT INTO datasets (id, name, variable, units, temporal_resolution, spatial_resolution, source, version, metadata) VALUES ($1,$2,$3,'per year','annual','city','synthetic observed hazard record',$4,'{}')", [datasetId(`obs:${h}`), `observed ${h} (synthetic)`, `obs:${h}`, "terra-v1"]);
  for (const s of SCENARIOS) await c.query("INSERT INTO scenarios (id, tenant_id, name, scenario_family, parameters, version) VALUES ($1, NULL, $2, $3, $4, $5)", [familyId(s), `${s} (built-in)`, s, { builtIn: true }, VERSION]);
  const keyOf: Record<string, "t" | "p" | "d" | "sl" | "fwi"> = { temperature: "t", precipitation: "p", drought: "d", sealevel: "sl", wildfire: "fwi" };
  for (const city of fx.cities) {
    const rid = regionId(city.id);
    await c.query(`INSERT INTO regions (id, slug, name, region_type, geom, centroid) VALUES ($1, $2, $3, 'coastal city (60 km buffer)',
      ST_Multi(ST_Buffer(ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography, 60000)::geometry), ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography)`, [rid, city.id, city.name, city.lon, city.lat]);
    const rows: [string, string, string, number, number | null, number | null][] = [];
    for (const [v, k] of Object.entries(keyOf)) {
      const vals = city.record.map((r) => r[k]), base = city.record.filter((r) => r.year >= 1951 && r.year <= 1980).map((r) => r[k]);
      const bm = base.reduce((a, b) => a + b, 0) / base.length, sorted = [...vals].sort((a, b) => a - b);
      city.record.forEach((r) => rows.push([rid, datasetId(v), `${r.year}-07-01`, r[k], sorted.indexOf(r[k]) / (sorted.length - 1), r[k] - bm]));
    }
    for (const h of HAZARDS) city.record.forEach((r) => rows.push([rid, datasetId(`obs:${h}`), `${r.year}-07-01`, r.obs[h], null, null]));
    await c.query(`INSERT INTO region_metrics (region_id, dataset_id, ts, value, percentile, anomaly) SELECT * FROM unnest($1::uuid[], $2::uuid[], $3::timestamptz[], $4::float8[], $5::float8[], $6::float8[])`,
      [rows.map((r) => r[0]), rows.map((r) => r[1]), rows.map((r) => r[2]), rows.map((r) => r[3]), rows.map((r) => r[4]), rows.map((r) => r[5])]);
    for (const p of city.projections)
      await c.query("INSERT INTO risk_scores (region_id, risk_type, horizon_year, scenario_id, tenant_id, score, confidence_low, confidence_high, metadata) VALUES ($1,$2,$3,$4,NULL,$5,$6,$7,$8)",
        [rid, p.hazard, p.horizon, familyId(p.scenario), p.score, p.scoreLow, p.scoreHigh, { mean: p.mean, low: p.low, high: p.high, baseline: p.baseline, truth: p.truth }]);
  }
  for (const s of SCENARIOS) {
    const rows = fx.cities.flatMap((ci) => ci.projections.filter((p) => p.scenario === s).map((p) => [ci.id, p.hazard, p.horizon, p.score, p.mean]));
    await c.query("UPDATE scenarios SET result_sha256 = $2 WHERE id = $1", [familyId(s), riskHash(rows)]);
  }
  await c.query("COMMIT");
  await c.end();
  console.log(JSON.stringify({ msg: "seeded", regions: fx.cities.length }));
}

if (import.meta.url === `file://${process.argv[1]}`) await seed(undefined, process.argv.includes("--reset"));
