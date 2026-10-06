// Typed client for the TERRA API (shapes match docs/openapi.json): bearer token, a W3C traceparent per call, an Idempotency-Key on
// every mutation, structured errors as ApiError.
import type { Backtest, City, Fit, Hazard, Projection, Scenario, Variable } from "@terra/domain";

export class ApiError extends Error {
  status: number; code: string; traceId?: string;
  constructor(status: number, code: string, message: string, traceId?: string) { super(message); this.status = status; this.code = code; this.traceId = traceId; }
}
const hex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join("");

export interface Region extends City { }
export interface Profile extends City { record: unknown[]; fits: Record<Hazard, Fit>; projections: Projection[] }
export interface SeriesPoint { year: number; mean: number; p10: number; p90: number }
export interface ScenarioRecord { id: string; name: string; family: Scenario; version: string; resultSha256: string; createdAt: string }

export class TerraClient {
  private base: string; private token?: string;
  constructor(base: string, token?: string) { this.base = base.replace(/\/$/, ""); this.token = token; }
  private async req<T>(method: string, path: string, body?: unknown, key?: string): Promise<T> {
    const headers: Record<string, string> = { traceparent: `00-${hex(16)}-${hex(8)}-01` };
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    if (method !== "GET") headers["idempotency-key"] = key ?? crypto.randomUUID();
    const r = await fetch(this.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new ApiError(r.status, j?.error?.code ?? "http_error", j?.error?.message ?? r.statusText, j?.error?.traceId);
    return j as T;
  }
  catalog() { return this.req<{ datasets: { id: string; variable: Variable; units: string }[]; regions: Region[]; scenarios: Scenario[]; backtests: Backtest[]; truthCoverage: Record<Hazard, { inside: number; of: number }> }>("GET", "/v1/catalog"); }
  profile(id: string) { return this.req<Profile>("GET", `/v1/regions/${id}/profile`); }
  timeseries(id: string, variable: Variable, scenario: Scenario) { return this.req<{ variable: Variable; scenario: Scenario; points: SeriesPoint[] }>("GET", `/v1/regions/${id}/timeseries?variable=${variable}&scenario=${scenario}`); }
  regionAt(lon: number, lat: number) { return this.req<{ items: Region[] }>("GET", `/v1/regions?lon=${lon}&lat=${lat}`); }
  createScenario(body: { name: string; family: Scenario; regions?: string[] }, key?: string) { return this.req<ScenarioRecord>("POST", "/v1/scenarios", body, key); }
  scenarioRisk(id: string, region?: string) { return this.req<{ scenario: ScenarioRecord; items: (Projection & { region: string })[] }>("GET", `/v1/scenarios/${id}/risk${region ? `?region=${region}` : ""}`); }
  compare(body: { region: string; variable: Variable; yearA: number; yearB: number; scenario: Scenario }, key?: string) { return this.req<{ a: SeriesPoint; b: SeriesPoint; delta: number }>("POST", "/v1/compare", body, key); }
  story(slug: string) { return this.req<{ slug: string; title: string; chapters: unknown[] }>("GET", `/v1/stories/${slug}`); }
}
