// Per-frame runtime outside React: motion orchestrator, telemetry, the intro scroll position and year playback.
import { Orchestrator } from "@terra/motion";
import { Telemetry } from "@terra/telemetry";
import { get, set } from "./store.ts";

export const orchestrator = new Orchestrator();
export const telemetry = new Telemetry((s) => {
  const api = process.env.NEXT_PUBLIC_API_URL;
  if (api && typeof navigator !== "undefined") navigator.sendBeacon?.(`${api}/v1/telemetry`, new Blob([JSON.stringify(s)], { type: "application/json" }));
});
/** fractional intro chapter 0..4, written by the Intro component */
export const introScroll = { f: 0 };

/** Year playback: 4 years per second; stops at 2100. */
export function advance(dtMs: number) {
  const s = get();
  if (!s.playing || s.motionPaused) return;
  const y = Math.min(2100, s.year + (dtMs / 1000) * 4);
  set({ year: y, playing: y < 2100 });
}

/** What the scene is drawing right now (read by the e2e tests; written by the scene each frame). */
export const sceneProbe = { layer: "" as string, morph: 1, frac: 0, opacity: 0, split: -1, particles: false, flow: "" as string, camDistance: 0, camTarget: [0, 0, 0] as number[], frames: 0 };
