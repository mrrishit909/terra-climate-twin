"use client";
import dynamic from "next/dynamic";
import { useEffect, useRef } from "react";
import { prefersReducedMotion } from "@terra/motion";
import { VARIABLES } from "@terra/domain";
import { ensureFrame, frameKey, frames, get, loadAll, loadSeries, selectCity, send, set, toggleAnomaly, useApp } from "./store.ts";
import { readLink, writeLink } from "./url.ts";
import { CHAPTERS, isIntro } from "./journey.ts";
import { sceneProbe, telemetry } from "./runtime.ts";
import Intro from "./ui/Intro.tsx";
import { Banner, CityList, Hint, Legend, RegionPanel, SplitHandle, Timeline, TopBar } from "./ui/Sandbox.tsx";
import { Help, Palette } from "./ui/Dialogs.tsx";
import ListView from "./ui/ListView.tsx";
import Hud from "./ui/Hud.tsx";

const Globe = dynamic(() => import("./scene/Globe.tsx"), { ssr: false });
const hasWebGL = () => { try { return !!document.createElement("canvas").getContext("webgl2"); } catch { return false; } };

function useKeyboard() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (["INPUT", "SELECT", "TEXTAREA"].includes(t?.tagName) || t?.closest?.("dialog")) return;
      const s = get();
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || e.key === "/") { e.preventDefault(); set({ palette: true }); return; }
      if (isIntro(s.view) || e.altKey || e.metaKey || e.ctrlKey) return;
      if (/^[1-6]$/.test(e.key)) { set({ layer: VARIABLES[+e.key - 1] }); return; }
      switch (e.key) {
        case " ": e.preventDefault(); set({ playing: !s.playing, motionPaused: false }); break;
        case "ArrowRight": set({ year: Math.min(2100, Math.round(s.year) + (e.shiftKey ? 10 : 1)), playing: false }); break;
        case "ArrowLeft": set({ year: Math.max(1950, Math.round(s.year) - (e.shiftKey ? 10 : 1)), playing: false }); break;
        case "c": case "C": set({ compare: { ...s.compare, on: !s.compare.on } }); break;
        case "a": case "A": toggleAnomaly(!s.anomaly.on); break;
        case "l": case "L": set({ listView: !s.listView }); break;
        case "m": case "M": set({ reduced: !s.reduced }); break;
        case "p": case "P": set({ motionPaused: !s.motionPaused, playing: false }); break;
        case "?": set({ help: true }); break;
        case "Escape": if (s.view === "region") selectCity(null); break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

function useDeepLink() {
  const ready = useApp((s) => s.load.status === "ready");
  const applied = useRef(false);
  useEffect(() => {
    if (!ready || applied.current) return;
    applied.current = true;
    const l = readLink(location.search);
    set((s) => ({ year: l.year ?? s.year, scenario: l.scenario ?? s.scenario, layer: l.layer ?? s.layer, horizon: l.horizon ?? s.horizon, listView: !!l.view, reduced: s.reduced || !!l.rm,
      compare: l.cmp !== undefined ? { on: true, year: l.cmp, split: l.split ?? 0.5 } : s.compare }));
    if (l.city) { send({ type: "ENTER" }); selectCity(l.city); }
    else if (l.enter || l.year !== undefined || l.cmp !== undefined || l.layer) send({ type: "ENTER" });
    let last = "";
    setInterval(() => {
      const s = get();
      if (isIntro(s.view)) return;
      const link = writeLink({ year: s.playing ? undefined : s.year, scenario: s.scenario, layer: s.layer, city: s.view === "region" ? s.cityId ?? undefined : undefined,
        cmp: s.compare.on ? s.compare.year : undefined, split: s.compare.on ? s.compare.split : undefined, horizon: s.horizon, view: s.listView ? "list" : undefined, rm: s.reduced || undefined, enter: true });
      if (link !== last) { last = link; history.replaceState(null, "", link); }
    }, 400);
  }, [ready]);
}

/** Frames are requested when the state that needs them changes (never from the render loop); the scene only reads them. */
function useFrameRequests() {
  const ready = useApp((s) => s.load.status === "ready"), layer = useApp((s) => s.layer), year = useApp((s) => s.year), scenario = useApp((s) => s.scenario);
  const cmpOn = useApp((s) => s.compare.on), cmpYear = useApp((s) => s.compare.year), view = useApp((s) => s.view);
  useEffect(() => {
    if (!ready) return;
    if (isIntro(view)) { for (const c of CHAPTERS) ensureFrame(c.layer, c.year, "middle").catch(() => {}); return; }
    // integer years only; the GPU blends the two around the slider position
    const y0 = Math.floor(year), y1 = Math.min(2100, y0 + 1);
    Promise.all([ensureFrame(layer, y0, scenario), ensureFrame(layer, y1, scenario)]).then(([a, b]) => {
      const s = get(), t = s.year - y0;
      if (s.layer === layer && Math.floor(s.year) === y0) set({ shown: { key: frameKey(layer, s.year, s.scenario), global: { mean: a.global.mean + (b.global.mean - a.global.mean) * t, p10: a.global.p10 + (b.global.p10 - a.global.p10) * t, p90: a.global.p90 + (b.global.p90 - a.global.p90) * t }, ms: 0 } });
    }).catch(() => {});
    if (cmpOn) ensureFrame(layer, Math.round(cmpYear), scenario).catch(() => {});
    if (get().anomaly.on) toggleAnomaly(true);
  }, [ready, layer, year, scenario, cmpOn, cmpYear, view]);
}

export default function App() {
  const view = useApp((s) => s.view), listView = useApp((s) => s.listView), webgl = useApp((s) => s.webgl), load = useApp((s) => s.load), announce = useApp((s) => s.announce), reduced = useApp((s) => s.reduced), scenario = useApp((s) => s.scenario);
  useKeyboard();
  useDeepLink();
  useEffect(() => {
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    set({ reduced: prefersReducedMotion() || readLink(location.search).rm === true, webgl: hasWebGL() ? "ok" : "unsupported" });
    const onChange = () => set({ reduced: mq.matches });
    mq.addEventListener("change", onChange);
    telemetry.start();
    loadAll();
    (window as unknown as { __terra: unknown }).__terra = { state: get, telemetry: () => telemetry.s, frames, probe: () => ({ ...sceneProbe }) }; // read-only handle for e2e tests and the recorder
    return () => mq.removeEventListener("change", onChange);
  }, []);
  useEffect(() => { document.documentElement.dataset.reduced = reduced ? "1" : "0"; }, [reduced]);
  useEffect(() => { loadSeries(); }, [scenario]);
  useFrameRequests();
  const intro = isIntro(view), show3d = !listView && webgl === "ok";
  return (
    <div className={`app view-${view} ${intro ? "is-intro" : "is-sandbox"}`}>
      <a className="skip" href="#main-panels">Skip to the panels</a>
      {webgl !== "unsupported" ? <div className="globe-wrap" aria-hidden={!show3d} style={{ visibility: show3d || intro ? "visible" : "hidden" }}><Globe /></div> : null}
      <div className="sr-only" role="status" aria-live="polite">{announce}</div>
      {load.status === "error" ? <div className="banner warn" role="alert">Could not load the fixtures: {load.message}. <button onClick={() => loadAll()}>Retry</button></div> : null}
      {load.status === "loading" ? <div className="loading" role="status">Loading…</div> : null}
      <Intro />
      {!intro ? (
        <>
          <TopBar />
          <Banner />
          <SplitHandle />
          <div id="main-panels" className="panels">
            {listView || webgl !== "ok" ? <ListView /> : null}
            <CityList />
            {view === "region" ? <RegionPanel /> : <Hint />}
          </div>
          <Legend />
          <Timeline />
          <Hud />
        </>
      ) : null}
      <Palette />
      <Help />
    </div>
  );
}
