// TERRA API: one Fastify process standing in for the blueprint's geospatial catalog, tile, climate-cube, risk, scenario,
// time-series, region-profile, story and auth services (see README "Not built" for why it is one process).
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import swagger from "@fastify/swagger";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  CITIES, HAZARDS, HIST_END, HORIZONS, MEMBERS, RANGE, SCENARIOS, STOPS, STORIES, UNITS, VARIABLES, YEAR0, YEAR1, ensemble, pointValue, quantile, renderTile, riskSummaryHtml,
  type Backtest, type Context, type Fit, type Hazard, type Projection, type Scenario, type Variable,
} from "../../../packages/domain/src/index.ts";
import { audit, canonical, pool, sha256, withTenant } from "./db.ts";
import { colorize, encodePng } from "./png.ts";
import { VERSION, familyId, regionId, riskHash } from "./seed.ts";

interface Auth { org: string; slug: string; role: "viewer" | "operator" | "admin"; label: string }
declare module "fastify" { interface FastifyRequest { auth?: Auth; traceId: string; t0: bigint } }
class ApiError extends Error {
  status: number; code: string; details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) { super(message); this.status = status; this.code = code; this.details = details; }
}

const Err = { type: "object", required: ["error"], properties: { error: { type: "object", required: ["code", "message"], properties: { code: { type: "string" }, message: { type: "string" }, traceId: { type: "string" }, details: {} } } } };
const Obj = { type: "object", additionalProperties: true };
const Arr = { type: "array", items: Obj };
const Point = { type: "object", properties: { year: { type: "integer" }, mean: { type: ["number", "null"] }, p10: { type: ["number", "null"] }, p90: { type: ["number", "null"] } } };
const ProjectionS = { type: "object", additionalProperties: true, required: ["hazard", "horizon", "scenario", "mean", "low", "high", "score"], properties: { hazard: { type: "string" }, horizon: { type: "integer" }, scenario: { type: "string" }, mean: { type: "number" }, low: { type: "number" }, high: { type: "number" }, baseline: { type: "number" }, score: { type: "number" }, scoreLow: { type: "number" }, scoreHigh: { type: "number" } } };
const RegionS = { type: "object", required: ["id", "name", "lon", "lat"], properties: { id: { type: "string" }, name: { type: "string" }, country: { type: "string" }, lon: { type: "number" }, lat: { type: "number" } } };
const ScenarioS = { type: "object", required: ["id", "name", "family", "version", "resultSha256"], properties: { id: { type: "string" }, name: { type: "string" }, family: { type: "string" }, version: { type: "string" }, resultSha256: { type: "string" }, createdAt: { type: "string" }, builtIn: { type: "boolean" } } };
const idem = { type: "object", properties: { "idempotency-key": { type: "string", minLength: 8, maxLength: 128 } }, required: ["idempotency-key"] };
const sec = [{ bearer: [] }];

export interface Fixture { cities: (typeof CITIES[number] & { record: { year: number; t: number; p: number; d: number; sl: number; fwi: number; obs: Record<Hazard, number> }[]; fits: Record<Hazard, Fit>; projections: Projection[] })[]; backtests: Backtest[]; truthCoverage: Record<Hazard, { inside: number; of: number }> }

function limiter(capacity: number, perSec: number) {
  const b = new Map<string, { tokens: number; at: number }>();
  return (key: string) => {
    const now = Date.now(), s = b.get(key) ?? { tokens: capacity, at: now };
    s.tokens = Math.min(capacity, s.tokens + ((now - s.at) / 1000) * perSec); s.at = now;
    const ok = s.tokens >= 1; if (ok) s.tokens -= 1; b.set(key, s);
    return { ok, remaining: Math.floor(s.tokens), resetS: Math.ceil((capacity - s.tokens) / perSec) };
  };
}

export async function build(opts: { rateLimit?: number; logger?: boolean } = {}) {
  const app = Fastify({ logger: opts.logger ?? true, genReqId: () => randomBytes(8).toString("hex"), bodyLimit: 128 * 1024 });
  const fxDir = new URL("../../../data/fixtures/", import.meta.url);
  const fx = JSON.parse(readFileSync(new URL("cities.json", fxDir), "utf8")) as Fixture;
  const L = JSON.parse(readFileSync(new URL("land.json", fxDir), "utf8")) as { land: number[] };
  const ctx: Context = { land: Float32Array.from(L.land, (v) => v / 16) };
  const city = (id: string) => { const c = fx.cities.find((x) => x.id === id); if (!c) throw new ApiError(404, "not_found", `no region ${id}`); return c; };
  const cubeCache = new Map<string, ReturnType<typeof ensemble>>();
  const cube = (v: Variable, year: number, s: Scenario) => {
    const k = `${v}:${year}:${year <= HIST_END ? "obs" : s}`;
    let e = cubeCache.get(k);
    if (!e) { e = ensemble(v, year, s, ctx); if (cubeCache.size > 200) cubeCache.clear(); cubeCache.set(k, e); }
    return e;
  };
  const limit = limiter(opts.rateLimit ?? 240, (opts.rateLimit ?? 240) / 60);
  const metrics = new Map<string, { n: number; errors: number; lat: number[] }>();

  await app.register(swagger, { openapi: { openapi: "3.1.0", info: { title: "TERRA API", version: "1.0.0", description: "Climate risk twin on synthetic climate cubes. Mutations need an Idempotency-Key. Errors are {error:{code,message,traceId}}. Lists are bounded; tiles are XYZ Web Mercator 256 px." }, components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } }, servers: [{ url: "http://localhost:8450" }] } });

  app.addHook("onRequest", async (req, reply) => {
    req.t0 = process.hrtime.bigint();
    const m = /^00-([0-9a-f]{32})-([0-9a-f]{16})-0[01]$/.exec(String(req.headers.traceparent ?? ""));
    req.traceId = m ? m[1] : randomBytes(16).toString("hex");
    reply.header("traceparent", `00-${req.traceId}-${randomBytes(8).toString("hex")}-01`).header("x-content-type-options", "nosniff").header("referrer-policy", "no-referrer");
    const origin = String(req.headers.origin ?? ""), allowed = (process.env.CORS_ORIGINS ?? "http://localhost:8451,http://127.0.0.1:8451,http://localhost:3000").split(",");
    if (allowed.includes(origin)) reply.header("access-control-allow-origin", origin).header("vary", "origin").header("access-control-allow-headers", "authorization,content-type,idempotency-key,traceparent").header("access-control-expose-headers", "traceparent,ratelimit-limit,ratelimit-remaining,ratelimit-reset");
    if (req.method === "OPTIONS") return reply.code(204).send();
    const h = String(req.headers.authorization ?? "");
    if (h.startsWith("Bearer ")) {
      const r = await pool.query("SELECT t.role, t.label, o.id, o.slug FROM api_tokens t JOIN organizations o ON o.id = t.organization_id WHERE t.token_sha256 = $1", [sha256(h.slice(7))]);
      if (!r.rows[0]) throw new ApiError(401, "unauthenticated", "unknown token");
      req.auth = { org: r.rows[0].id, slug: r.rows[0].slug, role: r.rows[0].role, label: r.rows[0].label };
    }
    const rl = limit(req.auth?.label ?? req.ip);
    reply.header("ratelimit-limit", opts.rateLimit ?? 240).header("ratelimit-remaining", rl.remaining).header("ratelimit-reset", rl.resetS);
    if (!rl.ok) { reply.header("retry-after", rl.resetS); throw new ApiError(429, "rate_limited", "too many requests"); }
  });
  app.addHook("onResponse", async (req, reply) => {
    const route = `${req.method} ${req.routeOptions.url ?? "unmatched"}`, m = metrics.get(route) ?? { n: 0, errors: 0, lat: [] };
    m.n++; if (reply.statusCode >= 500) m.errors++; m.lat.push(Number(process.hrtime.bigint() - req.t0) / 1e6); if (m.lat.length > 2000) m.lat.shift();
    metrics.set(route, m);
    req.log.info({ traceId: req.traceId, route, status: reply.statusCode, tenant: req.auth?.slug }, "request");
  });
  app.setErrorHandler((e: Error & { statusCode?: number; validation?: unknown }, req, reply) => {
    if (e instanceof ApiError) return reply.code(e.status).send({ error: { code: e.code, message: e.message, traceId: req.traceId, details: e.details } });
    if (e.validation) return reply.code(400).send({ error: { code: "invalid_request", message: e.message, traceId: req.traceId } });
    req.log.error({ err: e, traceId: req.traceId }, "unhandled");
    return reply.code(e.statusCode && e.statusCode < 500 ? e.statusCode : 500).send({ error: { code: "internal", message: e.statusCode && e.statusCode < 500 ? e.message : "internal error", traceId: req.traceId } });
  });
  const need = (req: FastifyRequest, role?: "operator"): Auth => {
    if (!req.auth) throw new ApiError(401, "unauthenticated", "Bearer token required");
    if (role && req.auth.role === "viewer") throw new ApiError(403, "forbidden", "viewer tokens cannot change anything");
    return req.auth;
  };
  async function idempotent(req: FastifyRequest, reply: FastifyReply, run: () => Promise<{ status: number; body: unknown }>) {
    const a = need(req, "operator"), key = String(req.headers["idempotency-key"]), hash = sha256(JSON.stringify(req.body ?? null));
    const prior = await withTenant(a.org, (c) => c.query("SELECT request_sha256, status, response FROM idempotency_keys WHERE key = $1", [key]));
    if (prior.rows[0]) {
      if (prior.rows[0].request_sha256 !== hash) throw new ApiError(409, "idempotency_conflict", "this Idempotency-Key was used with a different request");
      return reply.code(prior.rows[0].status).header("idempotent-replayed", "true").send(prior.rows[0].response);
    }
    const out = await run();
    await withTenant(a.org, (c) => c.query("INSERT INTO idempotency_keys (tenant_id, key, method, path, request_sha256, status, response) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING", [a.org, key, req.method, req.url, hash, out.status, out.body]));
    return reply.code(out.status).send(out.body);
  }
  const scen = (s: unknown): Scenario => { if (!(SCENARIOS as readonly unknown[]).includes(s)) throw new ApiError(400, "invalid_request", "scenario must be low, middle or high"); return s as Scenario; };
  const vari = (v: unknown): Variable => { if (!(VARIABLES as readonly unknown[]).includes(v)) throw new ApiError(400, "invalid_request", `variable must be one of ${VARIABLES.join(", ")}`); return v as Variable; };
  const series = (lon: number, lat: number, v: Variable, s: Scenario) => {
    const pts = [];
    for (let y = YEAR0; y <= YEAR1; y++) {
      if (y <= HIST_END) { const x = pointValue(v, y, s, 0, lon, lat, ctx); pts.push({ year: y, mean: x, p10: x, p90: x }); continue; }
      const xs = Array.from({ length: MEMBERS }, (_, k) => pointValue(v, y, s, k + 1, lon, lat, ctx)).sort((a, b) => a - b);
      pts.push({ year: y, mean: xs.reduce((a, b) => a + b, 0) / MEMBERS, p10: quantile(xs, 0.1), p90: quantile(xs, 0.9) });
    }
    return pts.map((p) => ({ year: p.year, mean: Number.isFinite(p.mean) ? p.mean : null, p10: Number.isFinite(p.p10) ? p.p10 : null, p90: Number.isFinite(p.p90) ? p.p90 : null }));
  };

  app.get("/healthz", { schema: { hide: true } }, async () => { await pool.query("SELECT 1"); return { ok: true, regions: fx.cities.length }; });
  app.get("/openapi.json", { schema: { hide: true } }, async () => app.swagger());
  app.get("/metrics", { schema: { hide: true } }, async (_, reply) => {
    const q = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };
    const lines = ["# TYPE terra_requests_total counter", "# TYPE terra_request_errors_total counter", "# TYPE terra_request_latency_ms summary"];
    for (const [r, m] of metrics) { lines.push(`terra_requests_total{route="${r}"} ${m.n}`, `terra_request_errors_total{route="${r}"} ${m.errors}`); for (const p of [0.5, 0.95, 0.99]) lines.push(`terra_request_latency_ms{route="${r}",quantile="${p}"} ${q(m.lat, p).toFixed(2)}`); }
    lines.push(`terra_cube_cache_entries ${cubeCache.size}`, `terra_db_pool_total ${pool.totalCount}`, `terra_db_pool_waiting ${pool.waitingCount}`);
    return reply.type("text/plain; version=0.0.4").send(lines.join("\n") + "\n");
  });

  app.get("/v1/catalog", { schema: { tags: ["catalog"], summary: "Datasets, regions, scenarios and the models' backtests", response: { 200: { type: "object", properties: { datasets: Arr, regions: { type: "array", items: RegionS }, scenarios: { type: "array", items: { type: "string" } }, backtests: Arr, truthCoverage: Obj } } } } }, async () => {
    const d = await pool.query("SELECT id, name, variable, units, temporal_resolution, spatial_resolution, source, version FROM datasets ORDER BY variable");
    return { datasets: d.rows, regions: fx.cities.map(({ id, name, country, lon, lat }) => ({ id, name, country, lon, lat })), scenarios: SCENARIOS, backtests: fx.backtests, truthCoverage: fx.truthCoverage };
  });

  app.get("/v1/tiles/:dataset/:z/:x/:y", { schema: { tags: ["tiles"], summary: "XYZ Web Mercator tile of a cube (PNG, or JSON values with ?format=json)", params: { type: "object", properties: { dataset: { type: "string" }, z: { type: "integer", minimum: 0, maximum: 12 }, x: { type: "integer", minimum: 0 }, y: { type: "integer", minimum: 0 } } }, querystring: { type: "object", properties: { year: { type: "integer", minimum: YEAR0, maximum: YEAR1, default: 2024 }, scenario: { type: "string", default: "middle" }, stat: { type: "string", enum: ["mean", "p10", "p90"], default: "mean" }, format: { type: "string", enum: ["png", "json"], default: "png" }, size: { type: "integer", enum: [64, 128, 256], default: 256 } } }, response: { 400: Err } } }, async (req, reply) => {
    const p = req.params as { dataset: string; z: number; x: number; y: number }, q = req.query as { year: number; scenario: string; stat: "mean" | "p10" | "p90"; format: string; size: number };
    const v = vari(p.dataset), s = scen(q.scenario);
    let t: Float32Array;
    try { t = renderTile(cube(v, q.year, s)[q.stat], p.z, p.x, p.y, q.size); } catch (e) { if (e instanceof RangeError) throw new ApiError(400, "tile_out_of_range", `no tile ${p.z}/${p.x}/${p.y}`); throw e; }
    reply.header("cache-control", "public, max-age=86400").header("x-dataset-version", "climate-v1");
    if (q.format === "json") return { size: q.size, units: UNITS[v], values: Array.from(t, (x) => (Number.isFinite(x) ? +x.toFixed(4) : null)) };
    return reply.type("image/png").send(encodePng(q.size, q.size, colorize(t, ...RANGE[v], STOPS[v])));
  });

  app.get("/v1/regions", { schema: { tags: ["regions"], summary: "Regions containing a point (PostGIS ST_Contains)", querystring: { type: "object", required: ["lon", "lat"], properties: { lon: { type: "number", minimum: -180, maximum: 180 }, lat: { type: "number", minimum: -90, maximum: 90 } } }, response: { 200: { type: "object", properties: { items: { type: "array", items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, distanceKm: { type: "number" } } } } } }, 400: Err } } }, async (req) => {
    const q = req.query as { lon: number; lat: number };
    const r = await pool.query("SELECT slug, name, ST_Distance(centroid, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography) / 1000 AS km FROM regions WHERE ST_Contains(geom, ST_SetSRID(ST_MakePoint($1, $2), 4326)) ORDER BY km", [q.lon, q.lat]);
    return { items: r.rows.map((x) => ({ id: x.slug, name: x.name, distanceKm: +Number(x.km).toFixed(1) })) };
  });

  app.get("/v1/regions/:id/profile", { schema: { tags: ["regions"], params: { type: "object", properties: { id: { type: "string" } } }, response: { 200: { type: "object", additionalProperties: true, properties: { id: { type: "string" }, name: { type: "string" }, record: Arr, fits: Obj, projections: { type: "array", items: ProjectionS } } }, 404: Err } } }, async (req) => {
    const c = city((req.params as { id: string }).id);
    // observed record from region_metrics; projections from the built-in scenarios' risk rows; model fits from the registry (fixture)
    const m = await pool.query(`SELECT d.variable, extract(year FROM rm.ts)::int AS year, rm.value FROM region_metrics rm JOIN datasets d ON d.id = rm.dataset_id WHERE rm.region_id = $1 ORDER BY year`, [regionId(c.id)]);
    const by = new Map<number, Record<string, number>>();
    for (const r of m.rows) { const o = by.get(r.year) ?? {}; o[r.variable] = r.value; by.set(r.year, o); }
    const record = [...by.entries()].map(([year, o]) => ({ year, t: o.temperature, p: o.precipitation, d: o.drought, sl: o.sealevel, fwi: o.wildfire, obs: Object.fromEntries(HAZARDS.map((h) => [h, o[`obs:${h}`]])) }));
    const rs = await pool.query(`SELECT rs.risk_type, rs.horizon_year, s.scenario_family, rs.score, rs.confidence_low, rs.confidence_high, rs.metadata FROM risk_scores rs JOIN scenarios s ON s.id = rs.scenario_id WHERE rs.region_id = $1 AND rs.tenant_id IS NULL`, [regionId(c.id)]); // no tenant set: RLS shows only the built-in rows
    const projections = rs.rows.map((r) => ({ hazard: r.risk_type, horizon: r.horizon_year, scenario: r.scenario_family, score: r.score, scoreLow: r.confidence_low, scoreHigh: r.confidence_high, ...r.metadata }));
    return { id: c.id, name: c.name, country: c.country, lon: c.lon, lat: c.lat, record, fits: c.fits, projections };
  });

  app.get("/v1/regions/:id/timeseries", { schema: { tags: ["regions"], querystring: { type: "object", properties: { variable: { type: "string", default: "temperature" }, scenario: { type: "string", default: "middle" } } }, response: { 200: { type: "object", properties: { region: { type: "string" }, variable: { type: "string" }, scenario: { type: "string" }, units: { type: "string" }, points: { type: "array", items: Point } } }, 400: Err, 404: Err } } }, async (req) => {
    const c = city((req.params as { id: string }).id), q = req.query as { variable: string; scenario: string }, v = vari(q.variable), s = scen(q.scenario);
    return { region: c.id, variable: v, scenario: s, units: UNITS[v], points: series(c.lon, c.lat, v, s) };
  });

  app.get("/v1/regions/:id/summary", { schema: { tags: ["regions"], summary: "One-page risk summary (HTML)", querystring: { type: "object", properties: { scenario: { type: "string", default: "middle" }, horizon: { type: "integer", enum: [...HORIZONS], default: 2050 } } }, response: { 400: Err, 404: Err } } }, async (req, reply) => {
    const c = city((req.params as { id: string }).id), q = req.query as { scenario: string; horizon: number };
    const html = riskSummaryHtml({ city: c, scenario: scen(q.scenario), horizon: q.horizon, projections: c.projections, backtests: fx.backtests, generatedAt: new Date().toISOString().slice(0, 10), scenarioVersion: VERSION });
    return reply.type("text/html; charset=utf-8").header("content-disposition", `attachment; filename="terra-risk-${c.id}-${q.scenario}-${q.horizon}.html"`).send(html);
  });

  app.post("/v1/scenarios", { preValidation: async (req) => { need(req, "operator"); }, schema: { tags: ["scenarios"], security: sec, summary: "Create a versioned scenario run for a set of regions (reproducible: same inputs, same result hash)", headers: idem, body: { type: "object", required: ["name", "family"], properties: { name: { type: "string", minLength: 1, maxLength: 80 }, family: { type: "string", enum: [...SCENARIOS] }, regions: { type: "array", items: { type: "string" }, maxItems: 50 } } }, response: { 201: ScenarioS, 400: Err, 401: Err, 403: Err, 404: Err, 409: Err } } }, async (req, reply) =>
    idempotent(req, reply, async () => {
      const a = need(req, "operator"), b = req.body as { name: string; family: Scenario; regions?: string[] };
      const regions = (b.regions ?? fx.cities.map((c) => c.id)).map(city);
      const id = randomBytes(16).toString("hex").replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, "$1-$2-4$3-8$4-$5");
      const rows = regions.flatMap((c) => c.projections.filter((p) => p.scenario === b.family).map((p) => [c.id, p.hazard, p.horizon, p.score, p.mean]));
      const hash = riskHash(rows);
      await withTenant(a.org, async (db) => {
        await db.query("INSERT INTO scenarios (id, tenant_id, name, scenario_family, parameters, version, result_sha256, created_by_label) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [id, a.org, b.name, b.family, { regions: regions.map((c) => c.id) }, VERSION, hash, a.label]);
        for (const c of regions) for (const p of c.projections.filter((x) => x.scenario === b.family))
          await db.query("INSERT INTO risk_scores (region_id, risk_type, horizon_year, scenario_id, tenant_id, score, confidence_low, confidence_high, metadata) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)", [regionId(c.id), p.hazard, p.horizon, id, a.org, p.score, p.scoreLow, p.scoreHigh, { mean: p.mean, low: p.low, high: p.high, baseline: p.baseline }]);
        await audit(db, a.org, a.label, "scenario.create", id, { family: b.family, regions: regions.length, sha256: hash }, req.traceId);
      });
      return { status: 201, body: { id, name: b.name, family: b.family, version: VERSION, resultSha256: hash, createdAt: new Date().toISOString(), builtIn: false } };
    }));

  app.get("/v1/scenarios/:id/risk", { schema: { tags: ["scenarios"], security: sec, querystring: { type: "object", properties: { region: { type: "string" } } }, response: { 200: { type: "object", properties: { scenario: ScenarioS, items: Arr }, required: ["scenario", "items"] }, 401: Err, 404: Err } } }, async (req) => {
    const a = need(req), id = (req.params as { id: string }).id, region = (req.query as { region?: string }).region;
    if (!/^[0-9a-f-]{36}$/.test(id) && !(SCENARIOS as readonly string[]).includes(id)) throw new ApiError(400, "invalid_request", "bad scenario id");
    const sid = (SCENARIOS as readonly string[]).includes(id) ? familyId(id) : id;
    return withTenant(a.org, async (db) => {
      const s = await db.query("SELECT id, name, scenario_family, version, result_sha256, created_at, tenant_id IS NULL AS built_in FROM scenarios WHERE id = $1 AND deleted_at IS NULL", [sid]);
      if (!s.rows[0]) throw new ApiError(404, "not_found", `no scenario ${id}`); // other tenants' scenarios are invisible, so they 404 too
      const r = await db.query(`SELECT g.slug, rs.risk_type, rs.horizon_year, rs.score, rs.confidence_low, rs.confidence_high, rs.metadata FROM risk_scores rs JOIN regions g ON g.id = rs.region_id WHERE rs.scenario_id = $1 AND ($2::text IS NULL OR g.slug = $2) ORDER BY g.slug, rs.risk_type, rs.horizon_year`, [sid, region ?? null]);
      const x = s.rows[0];
      return { scenario: { id: x.id, name: x.name, family: x.scenario_family, version: x.version, resultSha256: x.result_sha256, createdAt: new Date(x.created_at).toISOString(), builtIn: x.built_in },
        items: r.rows.map((y) => ({ region: y.slug, hazard: y.risk_type, horizon: y.horizon_year, score: y.score, scoreLow: y.confidence_low, scoreHigh: y.confidence_high, mean: y.metadata.mean, low: y.metadata.low, high: y.metadata.high, baseline: y.metadata.baseline })) };
    });
  });

  app.post("/v1/compare", { schema: { tags: ["compare"], summary: "Value at a region in two years, with ensemble spread (read-only, no idempotency key needed)", body: { type: "object", required: ["region", "variable", "yearA", "yearB"], properties: { region: { type: "string" }, variable: { type: "string" }, yearA: { type: "integer", minimum: YEAR0, maximum: YEAR1 }, yearB: { type: "integer", minimum: YEAR0, maximum: YEAR1 }, scenario: { type: "string", default: "middle" } } }, response: { 200: { type: "object", properties: { region: { type: "string" }, variable: { type: "string" }, units: { type: "string" }, a: Point, b: Point, delta: { type: ["number", "null"] } } }, 400: Err, 404: Err } } }, async (req) => {
    const b = req.body as { region: string; variable: string; yearA: number; yearB: number; scenario: string };
    const c = city(b.region), v = vari(b.variable), s = scen(b.scenario), pts = series(c.lon, c.lat, v, s);
    const a = pts.find((p) => p.year === b.yearA)!, z = pts.find((p) => p.year === b.yearB)!;
    return { region: c.id, variable: v, units: UNITS[v], a, b: z, delta: a.mean !== null && z.mean !== null ? z.mean - a.mean : null };
  });

  app.get("/v1/stories/:slug", { schema: { tags: ["stories"], response: { 200: { type: "object", properties: { slug: { type: "string" }, title: { type: "string" }, chapters: Arr } }, 404: Err } } }, async (req) => {
    const s = STORIES[(req.params as { slug: string }).slug];
    if (!s) throw new ApiError(404, "not_found", "no such story");
    return s;
  });

  app.get("/v1/audit", { schema: { tags: ["admin"], security: sec, response: { 200: { type: "object", properties: { items: Arr, chainValid: { type: "boolean" } } }, 401: Err } } }, async (req) => {
    const a = need(req);
    const r = await withTenant(a.org, (c) => c.query("SELECT tenant_id, actor, action, target, detail, prev_hash, hash, at FROM audit_log ORDER BY id"));
    let prev = "genesis", ok = true;
    for (const x of r.rows) { if (x.prev_hash !== prev || sha256(prev + canonical({ tenant: x.tenant_id, actor: x.actor, action: x.action, target: x.target, detail: x.detail })) !== x.hash) ok = false; prev = x.hash; }
    return { items: r.rows.map((x) => ({ actor: x.actor, action: x.action, target: x.target, at: x.at })), chainValid: ok };
  });

  app.post("/v1/telemetry", { schema: { hide: true } }, async (req, reply) => {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    if (!body || typeof body !== "object") throw new ApiError(400, "invalid_request", "telemetry sample must be an object");
    await pool.query("INSERT INTO client_telemetry (sample) VALUES ($1)", [body]);
    return reply.code(204).send();
  });
  return app;
}
