/// <reference lib="webworker" />
// Climate-cube service for the sandbox: computes ensemble fields, flows, anomalies and point series from the generator, so the
// public demo needs no backend. Frames are cached by (variable, year to 0.05, scenario).
import { MEMBERS, HIST_END, YEAR0, YEAR1, anomalies, areaMean, currents, ensemble, pointValue, quantile, wind, type Context } from "@terra/domain";
import type { FromWorker, SeriesPoint, ToWorker } from "./protocol.ts";

const post = (m: FromWorker, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);
let ctx: Context = { land: new Float32Array(0) };
const cache = new Map<string, { mean: Float32Array; p10: Float32Array; p90: Float32Array; global: { mean: number; p10: number; p90: number } }>();

self.onmessage = (ev: MessageEvent<ToWorker>) => {
  const m = ev.data;
  try {
    if (m.type === "init") {
      const t0 = performance.now();
      ctx = { land: Float32Array.from(m.land, (v) => v / 16) };
      post({ type: "ready", ms: performance.now() - t0 });
    } else if (m.type === "frame") {
      const t0 = performance.now();
      const year = Math.round(m.year * 20) / 20, key = `${m.variable}:${year}:${m.scenario}`;
      let f = cache.get(key);
      if (!f) {
        const e = ensemble(m.variable, year, m.scenario, ctx);
        f = { ...e, global: { mean: areaMean(e.mean), p10: areaMean(e.p10), p90: areaMean(e.p90) } };
        if (cache.size > 120) cache.clear();
        cache.set(key, f);
      }
      // copies, so the cache survives the transfer
      const out = { mean: f.mean.slice(), p10: f.p10.slice(), p90: f.p90.slice() };
      post({ type: "frame", id: m.id, ...out, global: f.global, ms: performance.now() - t0 }, [out.mean.buffer, out.p10.buffer, out.p90.buffer]);
    } else if (m.type === "flow") {
      const f = m.kind === "wind" ? wind() : currents(ctx);
      post({ type: "flow", id: m.id, u: f.u, v: f.v }, [f.u.buffer, f.v.buffer]);
    } else if (m.type === "anomaly") {
      const a = anomalies(m.variable, Math.round(m.year), m.scenario, ctx);
      post({ type: "anomaly", id: m.id, z: a.z, regions: a.regions.slice(0, 12) }, [a.z.buffer]);
    } else if (m.type === "series") {
      const series: Record<string, SeriesPoint[]> = {};
      for (const v of m.variables) {
        const pts: SeriesPoint[] = [];
        for (let y = YEAR0; y <= YEAR1; y++) {
          if (y <= HIST_END) { const x = pointValue(v, y, m.scenario, 0, m.lon, m.lat, ctx); pts.push({ year: y, mean: x, p10: x, p90: x }); continue; }
          const xs = Array.from({ length: MEMBERS }, (_, k) => pointValue(v, y, m.scenario, k + 1, m.lon, m.lat, ctx)).sort((a, b) => a - b);
          pts.push({ year: y, mean: xs.reduce((s, x) => s + x, 0) / MEMBERS, p10: quantile(xs, 0.1), p90: quantile(xs, 0.9) });
        }
        series[v] = pts;
      }
      post({ type: "series", id: m.id, series });
    }
  } catch (e) {
    post({ type: "error", id: "id" in m ? m.id : -1, message: e instanceof Error ? e.message : String(e) });
  }
};
