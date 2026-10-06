// Page <-> climate worker messages. Grids are NX x NY Float32Array, row 0 = south, NaN where a variable is undefined.
import type { AnomalyRegion, Scenario, Variable } from "@terra/domain";

export type Stat = "mean" | "p10" | "p90";
export interface SeriesPoint { year: number; mean: number; p10: number; p90: number }

export type ToWorker =
  | { type: "init"; land: number[] }
  | { type: "frame"; id: number; variable: Variable; year: number; scenario: Scenario }
  | { type: "flow"; id: number; kind: "wind" | "currents" }
  | { type: "anomaly"; id: number; variable: Variable; year: number; scenario: Scenario }
  | { type: "series"; id: number; lon: number; lat: number; scenario: Scenario; variables: Variable[] };

export type FromWorker =
  | { type: "ready"; ms: number }
  | { type: "frame"; id: number; mean: Float32Array; p10: Float32Array; p90: Float32Array; global: { mean: number; p10: number; p90: number }; ms: number }
  | { type: "flow"; id: number; u: Float32Array; v: Float32Array }
  | { type: "anomaly"; id: number; z: Float32Array; regions: AnomalyRegion[] }
  | { type: "series"; id: number; series: Record<string, SeriesPoint[]> }
  | { type: "error"; id: number; message: string };
