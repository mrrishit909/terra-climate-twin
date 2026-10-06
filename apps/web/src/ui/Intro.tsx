"use client";
// The documentary: five chapters scrolled over the live globe. Scrolling drives the camera and morphs the globe's material from one
// dataset to the next; every number is computed from the same cubes the sandbox uses.
import { useEffect, useRef, useState } from "react";
import { STORIES, fill, globalWarming, globalSeaLevel } from "@terra/domain";
import { ensureFrame, get, selectCity, send, set, useApp } from "../store.ts";
import { introScroll } from "../runtime.ts";
import { n } from "./fmt.ts";

export default function Intro() {
  const ref = useRef<HTMLDivElement>(null);
  const view = useApp((s) => s.view);
  const ready = useApp((s) => s.load.status === "ready");
  const [g, setG] = useState<Record<string, { mean: number; p10: number; p90: number }>>({});
  useEffect(() => {
    if (!ready) return;
    Promise.all([ensureFrame("temperature", 2024, "middle"), ensureFrame("ocean", 2024, "middle"), ensureFrame("wildfire", 1990, "middle"), ensureFrame("wildfire", 2024, "middle"), ensureFrame("temperature", 2090, "middle")])
      .then(([t, o, w0, w, t9]) => setG({ t: t.global, o: o.global, w0: w0.global, w: w.global, t9: t9.global })).catch(() => {});
  }, [ready]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onScroll = () => {
      const secs = [...el.querySelectorAll<HTMLElement>("[data-chapter]")], mid = el.scrollTop + el.clientHeight * 0.5;
      let f = 0;
      secs.forEach((s, i) => { if (mid >= s.offsetTop) f = Math.min(4, i + Math.min(1, (mid - s.offsetTop) / s.offsetHeight)); });
      introScroll.f = Math.max(0, f - 0.5);
      const ch = Math.min(4, Math.round(introScroll.f));
      if (get().view !== `intro${ch}`) send({ type: "CHAPTER", n: ch });
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => el.removeEventListener("scroll", onScroll);
  }, []);
  const go = (k: number) => ref.current?.querySelectorAll<HTMLElement>("[data-chapter]")[k]?.scrollIntoView({ behavior: get().reduced ? "auto" : "smooth" });
  const vals: Record<string, string> = g.t ? { t2024: n(g.t.mean, 2), o2024: n(g.o.mean, 2), sl2024: n(globalSeaLevel(2024, "middle", 0), 0), w1990: n(g.w0.mean, 1), w2024: n(g.w.mean, 1), t2090lo: n(g.t9.p10, 2), t2090hi: n(g.t9.p90, 2) } : {};
  const story = STORIES["from-orbit"];
  return (
    <div className="intro" ref={ref} aria-label="Introduction" hidden={!view.startsWith("intro")}>
      {story.chapters.map((c, i) => (
        <section key={c.id} data-chapter={i} className="chapter">
          {i === 0 ? <p className="kicker">TERRA · planetary climate digital twin</p> : null}
          {i === 0 ? <h1>{c.title}</h1> : <h2>{i === 4 ? `${c.title} +${n(globalWarming(2090, "middle"), 1)} °C.` : c.title}</h2>}
          <p>{fill(c.body, vals)}{i === 0 ? " Scroll to come down from orbit." : i === 1 ? " The streaks are near-surface winds: trades, westerlies, polar easterlies." : i === 2 ? " The currents circle the subtropical gyres." : i === 4 ? " Every projection carries its spread, and every risk model is scored on years it never saw." : ""}</p>
          {i === 0 ? <><p className="badge-line"><span className="badge">SYNTHETIC DATA</span> The climate here is generated, with realistic shapes. It is not a climate projection and not any real place&apos;s future.</p><button className="ghost" onClick={() => go(1)}>Start</button></> : null}
          {i === 4 ? (
            <div className="cta">
              <button className="primary" onClick={() => send({ type: "ENTER" })}>Open the risk platform</button>
              <button className="ghost" onClick={() => { set({ year: 2090, scenario: "high", horizon: 2090 }); send({ type: "ENTER" }); selectCity("miami"); }}>Go to Miami in 2090</button>
            </div>
          ) : null}
        </section>
      ))}
    </div>
  );
}
