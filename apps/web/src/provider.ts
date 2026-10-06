// Data providers. StaticProvider: fixtures + the in-browser climate worker (the public sandbox). ApiProvider: the Docker stack's
// API for catalog, profiles, risk and the summary export; globe frames still come from the worker (same generator, same numbers).
// Both can be told to fail ("cube service outage") so the recovery path can be shown.
import { traceparent } from "@terra/telemetry";
import { TerraClient } from "@terra/sdk";
import type { Backtest, City, Fit, Hazard, Projection, Scenario } from "@terra/domain";

export class FeedError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

export interface CityData extends City { record: { year: number; t: number; p: number; d: number; sl: number; fwi: number; obs: Record<Hazard, number> }[]; fits: Record<Hazard, Fit>; projections: Projection[] }
export interface Fixtures { land: number[]; cities: CityData[]; backtests: Backtest[]; truthCoverage: Record<Hazard, { inside: number; of: number }>; coast: Record<string, number[][][]> }

export interface DataProvider {
  readonly kind: "static" | "api";
  down: boolean;
  load(): Promise<Fixtures>;
  /** guards every cube request: throws while the service is "down" */
  check(): void;
  summary(cityId: string, scenario: Scenario, horizon: number, local: () => string): Promise<string>;
}

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { traceparent: traceparent(), ...(init?.headers ?? {}) } });
  if (!r.ok) throw new FeedError(r.status, `${r.status} ${r.statusText}`);
  return r.json() as Promise<T>;
}

export class StaticProvider implements DataProvider {
  readonly kind = "static" as const;
  down = false;
  async load(): Promise<Fixtures> {
    const [land, cities, coast] = await Promise.all([getJson<{ land: number[] }>(`${base}/data/land.json`), getJson<{ cities: CityData[]; backtests: Backtest[]; truthCoverage: Fixtures["truthCoverage"] }>(`${base}/data/cities.json`), getJson<Fixtures["coast"]>(`${base}/data/coast.json`)]);
    return { land: land.land, ...cities, coast };
  }
  check() { if (this.down) throw new FeedError(503, "climate-cube service unavailable (simulated outage)"); }
  async summary(_c: string, _s: Scenario, _h: number, local: () => string) { this.check(); return local(); }
}

export class ApiProvider implements DataProvider {
  readonly kind = "api" as const;
  down = false;
  private client: TerraClient;
  private url: string;
  constructor(url: string, token: string) { this.url = url; this.client = new TerraClient(url, token); }
  async load(): Promise<Fixtures> {
    const [land, cat, coast] = await Promise.all([getJson<{ land: number[] }>(`${base}/data/land.json`), this.client.catalog(), getJson<Fixtures["coast"]>(`${base}/data/coast.json`)]);
    const cities = await Promise.all(cat.regions.map((r: { id: string }) => this.client.profile(r.id)));
    return { land: land.land, cities: cities as unknown as CityData[], backtests: cat.backtests, truthCoverage: cat.truthCoverage, coast };
  }
  check() { if (this.down) throw new FeedError(503, "climate-cube service unavailable (simulated outage)"); }
  async summary(cityId: string, scenario: Scenario, horizon: number) {
    this.check();
    const r = await fetch(`${this.url}/v1/regions/${cityId}/summary?scenario=${scenario}&horizon=${horizon}`, { headers: { traceparent: traceparent() } });
    if (!r.ok) throw new FeedError(r.status, `${r.status}`);
    return r.text();
  }
}

export function makeProvider(): DataProvider {
  const api = process.env.NEXT_PUBLIC_API_URL;
  return api ? new ApiProvider(api, process.env.NEXT_PUBLIC_DEMO_TOKEN ?? "coastal-analyst-demo") : new StaticProvider();
}

export async function withRetry<T>(fn: () => Promise<T>, onWait: (attempt: number, ms: number, err: Error) => void, max = 8): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try { return await fn(); } catch (e) {
      if (attempt >= max) throw e;
      const ms = Math.min(16000, 1000 * 2 ** (attempt - 1));
      onWait(attempt, ms, e as Error);
      await new Promise((r) => setTimeout(r, ms));
    }
  }
}
