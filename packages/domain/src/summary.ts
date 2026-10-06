// One-page risk summary: a self-contained, printable HTML document for one city, scenario and horizon. The browser downloads it;
// the API serves the same bytes at GET /v1/regions/{id}/summary.
import { SCENARIO_LABEL, type Scenario } from "./climate.ts";
import { HAZARDS, HAZARD_UNIT, type Backtest, type Hazard, type Projection } from "./hazards.ts";
import type { City } from "./cities.ts";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const f = (x: number) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2));

export function riskSummaryHtml(o: { city: City; scenario: Scenario; horizon: number; projections: Projection[]; backtests: Backtest[]; generatedAt: string; scenarioVersion: string }): string {
  const rows = HAZARDS.map((h: Hazard) => {
    const p = o.projections.find((x) => x.hazard === h && x.scenario === o.scenario && x.horizon === o.horizon)!;
    const b = o.backtests.find((x) => x.hazard === h)!;
    const bar = (v: number) => `<span class="bar" style="width:${Math.max(2, v)}%"></span>`;
    return `<tr><th>${h}</th><td>${f(p.baseline)}</td><td><b>${f(p.mean)}</b> <small>(${f(p.low)}–${f(p.high)})</small></td><td>${p.score} <small>(${p.scoreLow}–${p.scoreHigh})</small>${bar(p.score)}</td><td>${b.skill.toFixed(2)} / ${Math.round(b.coverage80 * 100)}%</td></tr><tr class="u"><td colspan="5">${esc(HAZARD_UNIT[h])}</td></tr>`;
  }).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>TERRA risk summary · ${esc(o.city.name)} · ${o.horizon}</title>
<style>body{font:13px/1.45 system-ui,sans-serif;color:#111;max-width:720px;margin:24px auto;padding:0 16px}h1{font-size:20px;margin:0}.wm{border:2px solid #b45309;color:#b45309;padding:6px 10px;margin:12px 0;font-weight:600}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:6px 4px;border-bottom:1px solid #ddd;vertical-align:top}tr.u td{color:#666;font-size:11px;border-bottom:1px solid #999;padding-top:0}.bar{display:block;height:6px;background:#b45309;margin-top:4px}small{color:#555}@media print{.wm{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style></head><body>
<h1>Climate risk summary: ${esc(o.city.name)}, ${esc(o.city.country)}</h1>
<p>${esc(SCENARIO_LABEL[o.scenario])} · ${o.horizon - 10}–${o.horizon + 9} average · scenario version ${esc(o.scenarioVersion)} · generated ${esc(o.generatedAt)}</p>
<p class="wm">SYNTHETIC DEMO DATA. Produced by the TERRA sandbox from generated climate cubes. Not a climate projection for ${esc(o.city.name)} and not advice.</p>
<table><thead><tr><th>Hazard</th><th>1991–2020</th><th>Projected (80% interval)</th><th>Score 0–100</th><th>Backtest skill / 80% coverage</th></tr></thead><tbody>${rows}</tbody></table>
<p><small>Score: 50 = the 1991–2020 level, 67 = doubled, 80 = four times. Intervals combine 10 ensemble members with parameter uncertainty; they do not include model-structure error. Each hazard model is calibrated separately on 1950–2004 and scored on 2005–2024; skill = 1 − MAE / MAE of the training-period climatology.</small></p>
</body></html>`;
}
