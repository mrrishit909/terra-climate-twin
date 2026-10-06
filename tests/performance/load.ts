// Load test: concurrent clients on the read paths (tiles, profiles, series, risk, region lookup).
// node tests/performance/load.ts [base] [clients] [seconds]
const [base = "http://127.0.0.1:8450", clients = "32", secs = "10"] = process.argv.slice(2);
const H = { authorization: "Bearer coastal-viewer-demo" };
const paths = ["/v1/tiles/temperature/3/2/3?year=2090&scenario=high", "/v1/regions/miami/profile", "/v1/regions/jakarta/timeseries?variable=sealevel&scenario=middle", "/v1/scenarios/high/risk?region=lagos", "/v1/regions?lon=4.4&lat=51.9", "/v1/tiles/sealevel/2/1/1?year=2050&scenario=low&format=json&size=64"];
const q = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))];
const lat: number[] = [], per: Record<string, number[]> = {}; let errors = 0;
const end = Date.now() + +secs * 1000;
await Promise.all(Array.from({ length: +clients }, async (_, c) => {
  for (let i = c; Date.now() < end; i++) {
    const path = paths[i % paths.length], t = performance.now();
    const r = await fetch(base + path, { headers: H }).catch(() => null);
    const ms = performance.now() - t; lat.push(ms); (per[path.split("?")[0]] ??= []).push(ms);
    if (!r || r.status >= 400) errors++;
    await r?.arrayBuffer();
  }
}));
console.log(JSON.stringify({ base, clients: +clients, seconds: +secs, requests: lat.length, rps: Math.round(lat.length / +secs), p50: +q(lat, 0.5).toFixed(1), p95: +q(lat, 0.95).toFixed(1), p99: +q(lat, 0.99).toFixed(1), errors,
  perRouteP95: Object.fromEntries(Object.entries(per).map(([k, v]) => [k, +q(v, 0.95).toFixed(1)])) }, null, 1));
