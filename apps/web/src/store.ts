// Application state, the source of truth. The scene reads frames from `frames` (mutable, not React state) and draws them.
import { useSyncExternalStore } from "react";
import { CITIES, riskSummaryHtml, type AnomalyRegion, type Scenario, type Variable } from "@terra/domain";
import { next, type JourneyEvent, type View } from "./journey.ts";
import { makeProvider, withRetry, type CityData, type DataProvider, type Fixtures } from "./provider.ts";
import { ClimateClient } from "./worker/client.ts";
import type { SeriesPoint } from "./worker/protocol.ts";

export interface Frame { key: string; variable: Variable; year: number; scenario: Scenario; mean: Float32Array; p10: Float32Array; p90: Float32Array; global: { mean: number; p10: number; p90: number } }

export interface AppState {
  view: View;
  fx: Fixtures | null;
  load: { status: "idle" | "loading" | "ready" | "error"; message?: string; workerMs?: number };
  feed: { status: "ok" | "down" | "retrying" | "recovered"; attempt: number; waitMs: number; message?: string; lastGood: number | null };
  layer: Variable;
  scenario: Scenario;
  year: number;
  playing: boolean;
  cityId: string | null;
  horizon: number;
  compare: { on: boolean; year: number; split: number };
  anomaly: { on: boolean; regions: AnomalyRegion[] };
  series: { cityId: string; scenario: Scenario; data: Record<string, SeriesPoint[]> } | null;
  shown: { key: string; global: Frame["global"]; ms: number } | null; // the frame the globe is showing
  listView: boolean; reduced: boolean; motionPaused: boolean; hud: boolean; palette: boolean; help: boolean;
  webgl: "ok" | "lost" | "unsupported";
  announce: string;
  exported: string | null;
}

const initial: AppState = {
  view: "intro0", fx: null, load: { status: "idle" }, feed: { status: "ok", attempt: 0, waitMs: 0, lastGood: null },
  layer: "temperature", scenario: "middle", year: 2024, playing: false, cityId: null, horizon: 2050,
  compare: { on: false, year: 2024, split: 0.5 }, anomaly: { on: false, regions: [] }, series: null, shown: null,
  listView: false, reduced: false, motionPaused: false, hud: false, palette: false, help: false, webgl: "ok", announce: "", exported: null,
};

let state: AppState = initial;
const subs = new Set<() => void>();
export const get = () => state;
export function set(p: Partial<AppState> | ((s: AppState) => Partial<AppState>)) { state = { ...state, ...(typeof p === "function" ? p(state) : p) }; for (const s of subs) s(); }
export function useApp<T>(sel: (s: AppState) => T): T {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => sel(state), () => sel(initial));
}
export const send = (e: JourneyEvent) => set((s) => ({ view: next(s.view, e) }));
export const say = (announce: string) => set({ announce });

export const provider: DataProvider = makeProvider();
export let worker: ClimateClient | null = null;
/** frames by key, plus the flows; the scene reads these directly */
export const frames = { byKey: new Map<string, Frame>(), wind: null as null | { u: Float32Array; v: Float32Array }, currents: null as null | { u: Float32Array; v: Float32Array }, anomaly: null as null | Float32Array, version: 0 };
export const frameKey = (v: Variable, year: number, s: Scenario) => `${v}:${Math.round(year * 20) / 20}:${year <= 2024 ? "obs" : s}`;

export async function loadAll() {
  set({ load: { status: "loading" } });
  try {
    const fx = await provider.load();
    worker?.terminate();
    worker = new ClimateClient(fx.land);
    const r = await worker.ready;
    const [w, c] = await Promise.all([worker.call<"flow">({ type: "flow", kind: "wind" }), worker.call<"flow">({ type: "flow", kind: "currents" })]);
    frames.wind = { u: w.u, v: w.v }; frames.currents = { u: c.u, v: c.v };
    set({ fx, load: { status: "ready", workerMs: Math.round(r.ms) }, feed: { status: "ok", attempt: 0, waitMs: 0, lastGood: Date.now() } });
  } catch (e) {
    set({ load: { status: "error", message: (e as Error).message } });
  }
}

const inflight = new Map<string, Promise<Frame>>();
/** Fetch a frame from the cube service (the worker), retrying with backoff while the service is down. */
export function ensureFrame(v: Variable, year: number, s: Scenario): Promise<Frame> {
  const key = frameKey(v, year, s);
  const have = frames.byKey.get(key);
  if (have) return Promise.resolve(have);
  const p0 = inflight.get(key);
  if (p0) return p0;
  const p = withRetry(async () => {
    provider.check();
    const m = await worker!.call<"frame">({ type: "frame", variable: v, year, scenario: s });
    return { key, variable: v, year, scenario: s, mean: m.mean, p10: m.p10, p90: m.p90, global: m.global } as Frame;
  }, (attempt, ms, err) => {
    set((st) => ({ feed: { ...st.feed, status: "retrying", attempt, waitMs: ms, message: err.message } }));
    say(`Climate-cube service unavailable. Showing the last frame. Retrying in ${Math.round(ms / 1000)} seconds.`);
  }).then((f) => {
    frames.byKey.set(key, f);
    if (frames.byKey.size > 80) frames.byKey.delete(frames.byKey.keys().next().value!);
    frames.version++;
    if (get().feed.status === "retrying") { set((st) => ({ feed: { ...st.feed, status: "recovered", attempt: 0, lastGood: Date.now() } })); say("Climate-cube service recovered."); }
    else set((st) => ({ feed: { ...st.feed, lastGood: Date.now() } }));
    return f;
  }).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

export const cityOf = (id: string | null): CityData | undefined => (id ? get().fx?.cities.find((c) => c.id === id) : undefined);

export function selectCity(id: string | null) {
  if (!id) { set({ cityId: null }); send({ type: "BACK" }); return; }
  const c = cityOf(id);
  if (!c) return;
  set({ cityId: id });
  send({ type: "SELECT_CITY" });
  say(`${c.name} selected. Regional profile open.`);
  loadSeries();
}

export async function loadSeries() {
  const s = get(), c = cityOf(s.cityId);
  if (!c || !worker) return;
  if (s.series?.cityId === c.id && s.series.scenario === s.scenario) return;
  const m = await worker.call<"series">({ type: "series", lon: c.lon, lat: c.lat, scenario: s.scenario, variables: ["temperature", "sealevel", "drought", "wildfire", "precipitation"] });
  if (get().cityId === c.id) set({ series: { cityId: c.id, scenario: s.scenario, data: m.series } });
}

export async function toggleAnomaly(on: boolean) {
  set((s) => ({ anomaly: { ...s.anomaly, on } }));
  if (!on || !worker) { frames.anomaly = null; frames.version++; return; }
  const s = get();
  const m = await worker.call<"anomaly">({ type: "anomaly", variable: "temperature", year: Math.round(s.year), scenario: s.scenario });
  frames.anomaly = m.z; frames.version++;
  set((st) => ({ anomaly: { on: st.anomaly.on, regions: m.regions } }));
  say(`${m.regions.length} regions unusually ${m.regions[0]?.sign === -1 ? "cold" : "warm"} for ${Math.round(s.year)}.`);
}

/** One-page risk summary for the selected city: downloaded as a self-contained HTML file. */
export async function exportSummary() {
  const s = get(), c = cityOf(s.cityId);
  if (!c || !s.fx) return;
  const city = CITIES.find((x) => x.id === c.id) ?? c;
  const html = await provider.summary(c.id, s.scenario, s.horizon, () => riskSummaryHtml({ city, scenario: s.scenario, horizon: s.horizon, projections: c.projections, backtests: s.fx!.backtests, generatedAt: new Date().toISOString().slice(0, 10), scenarioVersion: "climate-v1" }));
  const name = `terra-risk-${c.id}-${s.scenario}-${s.horizon}.html`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  set({ exported: name });
  say(`Risk summary for ${c.name} downloaded.`);
}
