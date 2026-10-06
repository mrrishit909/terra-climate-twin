// Colour scales shared by the globe shader, the regional map and the tile service.
import type { Variable } from "./climate.ts";

export const RANGE: Record<Variable | "anomaly", [number, number]> = { temperature: [-2, 8], ocean: [-1, 4], wildfire: [0, 100], drought: [-2, 3], precipitation: [-30, 30], sealevel: [0, 120], anomaly: [-4, 4] };
export type Stop = [number, string];
export const STOPS: Record<Variable | "anomaly", Stop[]> = {
  temperature: [[0, "#2f5aa8"], [0.2, "#e9eef5"], [0.45, "#f6c26b"], [0.7, "#e2552f"], [1, "#6d1022"]],
  ocean: [[0, "#2b4c8c"], [0.2, "#e5eef4"], [0.5, "#f3b562"], [1, "#a6262c"]],
  wildfire: [[0, "#2f3b2b"], [0.3, "#c9a227"], [0.6, "#e5652a"], [1, "#7a0d0d"]],
  drought: [[0, "#2f7a46"], [0.4, "#ecebd3"], [0.7, "#c48a3a"], [1, "#6b3a12"]],
  precipitation: [[0, "#7a4a14"], [0.5, "#efeee6"], [1, "#1f6f8b"]],
  sealevel: [[0, "#e6f0f7"], [0.4, "#7fb3d5"], [0.75, "#3b5ea8"], [1, "#2a1458"]],
  anomaly: [[0, "#2f5aa8"], [0.5, "#f2f2ee"], [1, "#b2182b"]],
};
