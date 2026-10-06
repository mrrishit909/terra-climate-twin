// API contract (every JSON body validated against the published OpenAPI 3.1), tiles, PostGIS region lookup, authorization matrix,
// tenant isolation under row-level security, idempotency, reproducible scenario runs, audit chain, rate limits.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Ajv } from "ajv";
import pg from "pg";
import { inflateSync } from "node:zlib";
import { migrate } from "../src/migrate.ts";
import { seed } from "../src/seed.ts";
import { build } from "../src/server.ts";
import { pool } from "../src/db.ts";
import { encodePng, colorize } from "../src/png.ts";

type App = Awaited<ReturnType<typeof build>>;
let app: App;
let spec: { paths: Record<string, Record<string, { responses: Record<string, { content?: { "application/json"?: { schema: object } } }> }>> };
const ajv = new Ajv({ strict: false, allErrors: true });
ajv.addFormat("uuid", /^[0-9a-f-]{36}$/).addFormat("date-time", (s: string) => !Number.isNaN(Date.parse(s)));
const AN = { authorization: "Bearer coastal-analyst-demo" }, VIEW = { authorization: "Bearer coastal-viewer-demo" }, OTHER = { authorization: "Bearer city-planner-demo" };

async function call(method: "GET" | "POST", url: string, headers: Record<string, string> = {}, body?: unknown, route?: string) {
  const r = await app.inject({ method, url, headers: body ? { "content-type": "application/json", ...headers } : headers, payload: body ? JSON.stringify(body) : undefined });
  const schema = spec.paths[route ?? url.split("?")[0]]?.[method.toLowerCase()]?.responses?.[String(r.statusCode)]?.content?.["application/json"]?.schema;
  if (schema && String(r.headers["content-type"]).includes("json") && !ajv.validate(schema, r.json())) throw new Error(`${method} ${url} ${r.statusCode} does not match its OpenAPI schema: ${ajv.errorsText()}`);
  return r;
}

beforeAll(async () => {
  await migrate();
  await seed(undefined, true);
  app = await build({ logger: false, rateLimit: 60 });
  await app.ready();
  spec = app.swagger() as unknown as typeof spec;
}, 120_000);
afterAll(async () => { await app.close(); await pool.end(); });

describe("contract", () => {
  it("is OpenAPI 3.1 and covers the blueprint's endpoints", () => {
    const s = app.swagger() as { openapi: string; paths: Record<string, unknown> };
    expect(s.openapi).toBe("3.1.0");
    for (const p of ["/v1/catalog", "/v1/tiles/{dataset}/{z}/{x}/{y}", "/v1/regions/{id}/profile", "/v1/regions/{id}/timeseries", "/v1/scenarios", "/v1/scenarios/{id}/risk", "/v1/compare", "/v1/stories/{slug}"]) expect(Object.keys(s.paths)).toContain(p);
  });
  it("catalog, profile, timeseries, compare, story, summary", async () => {
    const c = (await call("GET", "/v1/catalog")).json();
    expect(c.regions).toHaveLength(28);
    expect(c.datasets.map((d: { variable: string }) => d.variable)).toContain("sealevel");
    expect(c.backtests).toHaveLength(4);
    const p = (await call("GET", "/v1/regions/miami/profile", {}, undefined, "/v1/regions/{id}/profile")).json();
    expect(p.record).toHaveLength(75);
    expect(p.projections).toHaveLength(48);
    expect(p.projections.every((x: { low: number; high: number }) => x.low <= x.high)).toBe(true);
    const ts = (await call("GET", "/v1/regions/miami/timeseries?variable=sealevel&scenario=high", {}, undefined, "/v1/regions/{id}/timeseries")).json();
    expect(ts.points).toHaveLength(151);
    const last = ts.points.at(-1);
    expect(last.p90).toBeGreaterThan(last.p10); // future carries ensemble spread
    expect(ts.points[10].p10).toBe(ts.points[10].p90); // the observed past does not
    const cmp = (await call("POST", "/v1/compare", {}, { region: "miami", variable: "temperature", yearA: 2024, yearB: 2090, scenario: "high" })).json();
    expect(cmp.delta).toBeGreaterThan(1);
    expect((await call("GET", "/v1/stories/from-orbit", {}, undefined, "/v1/stories/{slug}")).json().chapters).toHaveLength(5);
    expect((await call("GET", "/v1/stories/nope", {}, undefined, "/v1/stories/{slug}")).statusCode).toBe(404);
    const html = await app.inject({ method: "GET", url: "/v1/regions/lagos/summary?scenario=low&horizon=2030" });
    expect(html.headers["content-type"]).toContain("text/html");
    expect(html.body).toContain("SYNTHETIC DEMO DATA");
    expect((await call("GET", "/v1/regions/atlantis/profile", {}, undefined, "/v1/regions/{id}/profile")).json().error.code).toBe("not_found");
    expect((await call("GET", "/v1/regions/miami/timeseries?variable=snow", {}, undefined, "/v1/regions/{id}/timeseries")).statusCode).toBe(400);
  });
  it("serves XYZ tiles as PNG and JSON, and refuses tiles that do not exist", async () => {
    const png = await app.inject({ method: "GET", url: "/v1/tiles/temperature/2/1/1?year=2090&scenario=high" });
    expect(png.headers["content-type"]).toBe("image/png");
    expect(png.rawPayload.subarray(1, 4).toString()).toBe("PNG");
    const j = (await call("GET", "/v1/tiles/sealevel/1/0/0?year=2050&format=json&size=64", {}, undefined, "/v1/tiles/{dataset}/{z}/{x}/{y}")).json();
    expect(j.values).toHaveLength(64 * 64);
    expect(j.values.some((v: number | null) => v === null)).toBe(true); // land is undefined for sea level
    expect((await call("GET", "/v1/tiles/temperature/1/2/0", {}, undefined, "/v1/tiles/{dataset}/{z}/{x}/{y}")).json().error.code).toBe("tile_out_of_range");
    // the encoder writes a valid zlib stream of filtered rows
    const raw = encodePng(2, 1, colorize(Float32Array.of(0, NaN), 0, 1, [[0, "#000000"], [1, "#ffffff"]]));
    const idat = raw.indexOf("IDAT"), len = raw.readUInt32BE(idat - 4);
    expect(Array.from(inflateSync(raw.subarray(idat + 4, idat + 4 + len)))).toEqual([0, 0, 0, 0, 255, 0, 0, 0, 0]);
  });
  it("finds the region containing a point with PostGIS", async () => {
    expect((await call("GET", "/v1/regions?lon=4.40&lat=51.9")).json().items[0].id).toBe("rotterdam");
    expect((await call("GET", "/v1/regions?lon=-40&lat=0")).json().items).toHaveLength(0);
  });
});

describe("authorization, tenancy, idempotency, reproducibility", () => {
  let mine = "";
  it("scenario runs need an operator token and an Idempotency-Key, and replay", async () => {
    const body = { name: "Gulf coast portfolio", family: "high", regions: ["miami", "new-orleans"] };
    expect((await call("POST", "/v1/scenarios", {}, body)).statusCode).toBe(401);
    expect((await call("POST", "/v1/scenarios", { ...VIEW, "idempotency-key": "viewer-try-1" }, body)).statusCode).toBe(403);
    expect((await call("POST", "/v1/scenarios", AN, body)).statusCode).toBe(400);
    const a = await call("POST", "/v1/scenarios", { ...AN, "idempotency-key": "gulf-run-0001" }, body);
    expect(a.statusCode).toBe(201);
    mine = a.json().id;
    const b = await call("POST", "/v1/scenarios", { ...AN, "idempotency-key": "gulf-run-0001" }, body);
    expect(b.headers["idempotent-replayed"]).toBe("true");
    expect(b.json().id).toBe(mine);
    expect((await call("POST", "/v1/scenarios", { ...AN, "idempotency-key": "gulf-run-0001" }, { ...body, family: "low" })).statusCode).toBe(409);
    // the same inputs again under a new key: a new run with the same result hash
    const c = await call("POST", "/v1/scenarios", { ...AN, "idempotency-key": "gulf-run-0002" }, body);
    expect(c.json().id).not.toBe(mine);
    expect(c.json().resultSha256).toBe(a.json().resultSha256);
    const r = (await call("GET", `/v1/scenarios/${mine}/risk?region=miami`, VIEW, undefined, "/v1/scenarios/{id}/risk")).json();
    expect(r.items).toHaveLength(16);
    expect(r.scenario.builtIn).toBe(false);
  });
  it("another tenant cannot read the run; built-in families are readable by all", async () => {
    expect((await call("GET", `/v1/scenarios/${mine}/risk`, OTHER, undefined, "/v1/scenarios/{id}/risk")).statusCode).toBe(404);
    expect((await call("GET", "/v1/scenarios/middle/risk?region=lagos", OTHER, undefined, "/v1/scenarios/{id}/risk")).json().items).toHaveLength(16);
    expect((await call("GET", "/v1/scenarios/middle/risk", {}, undefined, "/v1/scenarios/{id}/risk")).statusCode).toBe(401);
  });
  it("row-level security holds for a query without a WHERE clause", async () => {
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL ?? "postgresql://terra_app:app-dev-only@127.0.0.1:55450/terra" });
    await c.connect();
    expect((await c.query("SELECT count(*)::int n FROM scenarios WHERE tenant_id IS NOT NULL")).rows[0].n).toBe(0);
    const other = (await c.query("SELECT id FROM organizations WHERE slug = 'city-planning'")).rows[0].id;
    await c.query("BEGIN"); await c.query("SELECT set_config('app.tenant', $1, true)", [other]);
    expect((await c.query("SELECT count(*)::int n FROM scenarios WHERE tenant_id IS NOT NULL")).rows[0].n).toBe(0);
    await expect(c.query("INSERT INTO scenarios (id, tenant_id, name, scenario_family, version) SELECT gen_random_uuid(), id, 'x', 'low', 'v' FROM organizations WHERE slug = 'coastal-insurer'")).rejects.toThrow(/row-level security/);
    await c.query("ROLLBACK"); await c.end();
  });
  it("audit chain is intact and per tenant", async () => {
    const a = (await call("GET", "/v1/audit", AN)).json();
    expect(a.items.map((x: { action: string }) => x.action)).toEqual(["scenario.create", "scenario.create"]);
    expect(a.chainValid).toBe(true);
    expect((await call("GET", "/v1/audit", OTHER)).json().items).toHaveLength(0);
  });
});

describe("operations", () => {
  it("propagates trace ids, exposes RED metrics, rate-limits with headers", async () => {
    const tp = "00-0123456789abcdef0123456789abcdef-0123456789abcdef-01";
    expect(String((await app.inject({ method: "GET", url: "/v1/stories/from-orbit", headers: { traceparent: tp } })).headers.traceparent)).toContain("0123456789abcdef0123456789abcdef");
    expect((await app.inject({ method: "GET", url: "/metrics" })).body).toMatch(/terra_request_latency_ms\{route="GET \/v1\/catalog",quantile="0.95"\}/);
    let last = 200;
    for (let i = 0; i < 80 && last !== 429; i++) last = (await app.inject({ method: "GET", url: "/v1/stories/from-orbit", headers: VIEW })).statusCode;
    expect(last).toBe(429);
    const r = await app.inject({ method: "GET", url: "/v1/stories/from-orbit", headers: VIEW });
    expect(r.headers["retry-after"]).toBeDefined();
    expect(r.json().error.code).toBe("rate_limited");
  });
});
