// Authored scroll stories: each chapter names the layer the globe morphs to, the flow drawn on it, the year and the camera.
// Bodies use {placeholders} that the client fills from the cubes, so the text never carries a number the data does not.
import type { Variable } from "./climate.ts";

export interface Chapter { id: string; title: string; body: string; layer: Variable; flow: "wind" | "currents" | null; year: number; camera: { lon: number; lat: number; distance: number } }
export interface Story { slug: string; title: string; chapters: Chapter[] }

export const STORIES: Record<string, Story> = {
  "from-orbit": {
    slug: "from-orbit",
    title: "A planet you can scrub through time",
    chapters: [
      { id: "orbit", title: "A planet you can scrub through time.", body: "1950 to 2100, three emission scenarios, ten ensemble members each, computed in your browser.", layer: "temperature", flow: null, year: 2024, camera: { lon: -30, lat: 17, distance: 9 } },
      { id: "temperature", title: "Warming is not even.", body: "By 2024 the globe has warmed {t2024} °C against 1951–1980 in this world. Land warms faster than ocean and the Arctic fastest of all.", layer: "temperature", flow: "wind", year: 2024, camera: { lon: -40, lat: 26, distance: 3.3 } },
      { id: "ocean", title: "The ocean stores it.", body: "Sea-surface warming averages {o2024} °C, and the sea has risen about {sl2024} cm since the 1950s.", layer: "ocean", flow: "currents", year: 2024, camera: { lon: -150, lat: 6, distance: 3.2 } },
      { id: "wildfire", title: "Dry belts burn first.", body: "Fire weather on land went from {w1990} in 1990 to {w2024} in 2024 on this index.", layer: "wildfire", flow: "wind", year: 2024, camera: { lon: 20, lat: 31, distance: 3.1 } },
      { id: "future", title: "2090, middle scenario.", body: "The ensemble spans {t2090lo}–{t2090hi} °C globally.", layer: "temperature", flow: null, year: 2090, camera: { lon: -60, lat: 29, distance: 3.0 } },
    ],
  },
};

export const fill = (body: string, values: Record<string, string>) => body.replace(/\{(\w+)\}/g, (_, k) => values[k] ?? "…");
