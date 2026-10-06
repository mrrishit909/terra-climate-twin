export const n = (x: number, d = 1) => (Number.isFinite(x) ? x.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }) : "–");
export const signed = (x: number, d = 1) => (Number.isFinite(x) ? `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(d)}` : "–");
export const val = (x: number) => (!Number.isFinite(x) ? "–" : x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2));
export const year = (y: number) => String(Math.round(y));
export const LAYER_LABEL = { temperature: "Temperature", ocean: "Ocean", wildfire: "Wildfire weather", drought: "Drought", precipitation: "Precipitation", sealevel: "Sea level" } as const;
export const HAZARD_LABEL = { heat: "Extreme heat", flood: "Coastal flooding", wildfire: "Wildfire", drought: "Drought" } as const;
