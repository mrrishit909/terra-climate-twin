"use client";
// Text-and-table alternative to the globe: every number the globe and the profile show, without WebGL or motion.
import { HAZARDS, HORIZONS, SCENARIOS, SCENARIO_LABEL, globalWarming, globalSeaLevel } from "@terra/domain";
import { selectCity, useApp } from "../store.ts";
import { HAZARD_LABEL, n, val } from "./fmt.ts";

export default function ListView() {
  const fx = useApp((s) => s.fx), sc = useApp((s) => s.scenario), hz = useApp((s) => s.horizon), webgl = useApp((s) => s.webgl);
  if (!fx) return null;
  return (
    <main className="listview" aria-label="List view">
      {webgl !== "ok" ? <p className="banner warn" role="status">{webgl === "lost" ? "The GPU context was lost. The globe returns when the browser restores it; every number is here meanwhile." : "This browser has no WebGL, so the platform runs as tables."}</p> : null}
      <h2>Global warming and sea level by scenario (synthetic)</h2>
      <div className="table-wrap"><table>
        <caption>Global-mean warming (°C vs 1951–1980) / sea-level rise (cm), forced signal</caption>
        <thead><tr><th scope="col">Year</th>{SCENARIOS.map((s) => <th key={s} scope="col">{SCENARIO_LABEL[s]}</th>)}</tr></thead>
        <tbody>{[1980, 2000, 2024, 2050, 2070, 2090, 2100].map((y) => <tr key={y}><th scope="row">{y}</th>{SCENARIOS.map((s) => <td key={s}>{n(globalWarming(y, s), 2)} / {n(globalSeaLevel(y, s, 0), 0)}</td>)}</tr>)}</tbody>
      </table></div>
      <h2>City risk, {hz - 10}–{hz + 9}, {SCENARIO_LABEL[sc]}</h2>
      <div className="table-wrap"><table>
        <caption>Projected annual value (80% interval) and score; 1991–2020 level in brackets</caption>
        <thead><tr><th scope="col">City</th>{HAZARDS.map((h) => <th key={h} scope="col">{HAZARD_LABEL[h]}</th>)}<th scope="col" /></tr></thead>
        <tbody>{fx.cities.map((c) => (
          <tr key={c.id}><th scope="row">{c.name}</th>{HAZARDS.map((h) => { const p = c.projections.find((x) => x.hazard === h && x.scenario === sc && x.horizon === hz)!; return <td key={h}>{val(p.mean)} ({val(p.low)}–{val(p.high)}) · {p.score} <small>[{val(p.baseline)}]</small></td>; })}<td><button onClick={() => selectCity(c.id)}>Open</button></td></tr>
        ))}</tbody>
      </table></div>
      <h2>Backtests, 2005–2024</h2>
      <div className="table-wrap"><table>
        <thead><tr><th scope="col">Hazard</th><th scope="col">MAE model</th><th scope="col">MAE climatology</th><th scope="col">Skill</th><th scope="col">80% coverage</th><th scope="col">Truth inside 80% (all projections)</th></tr></thead>
        <tbody>{fx.backtests.map((b) => <tr key={b.hazard}><th scope="row">{HAZARD_LABEL[b.hazard]}</th><td>{n(b.maeModel, 2)}</td><td>{n(b.maeClimatology, 2)}</td><td>{n(b.skill, 2)}</td><td>{Math.round(b.coverage80 * 100)}%</td><td>{fx.truthCoverage[b.hazard].inside} / {fx.truthCoverage[b.hazard].of}</td></tr>)}</tbody>
      </table></div>
      <p className="muted small">Horizons available: {HORIZONS.join(", ")}.</p>
    </main>
  );
}
