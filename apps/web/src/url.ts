// Deep links: everything that defines what is on screen lives in the query string.
import { SCENARIOS, VARIABLES, type Scenario, type Variable } from "@terra/domain";

export interface LinkState { year?: number; scenario?: Scenario; layer?: Variable; city?: string; cmp?: number; split?: number; horizon?: number; view?: "list"; rm?: boolean; enter?: boolean }

export function readLink(search: string): LinkState {
  const q = new URLSearchParams(search), s: LinkState = {};
  const num = (k: string, lo: number, hi: number) => { const v = Number(q.get(k)); return q.get(k) !== null && Number.isFinite(v) && v >= lo && v <= hi ? v : undefined; };
  s.year = num("y", 1950, 2100);
  const sc = q.get("s"); if (sc && (SCENARIOS as readonly string[]).includes(sc)) s.scenario = sc as Scenario;
  const l = q.get("layer"); if (l && (VARIABLES as readonly string[]).includes(l)) s.layer = l as Variable;
  const c = q.get("city"); if (c && /^[a-z-]{2,30}$/.test(c)) s.city = c;
  s.cmp = num("cmp", 1950, 2100);
  s.split = num("split", 0.05, 0.95);
  const h = num("h", 2030, 2090); if (h !== undefined && [2030, 2050, 2070, 2090].includes(h)) s.horizon = h;
  if (q.get("view") === "list") s.view = "list";
  if (q.get("rm") === "1") s.rm = true;
  if (q.get("enter") === "1") s.enter = true;
  for (const k of Object.keys(s) as (keyof LinkState)[]) if (s[k] === undefined) delete s[k];
  return s;
}

export function writeLink(s: LinkState): string {
  const q = new URLSearchParams();
  if (s.year !== undefined) q.set("y", String(Math.round(s.year * 10) / 10));
  if (s.scenario) q.set("s", s.scenario);
  if (s.layer) q.set("layer", s.layer);
  if (s.city) q.set("city", s.city);
  if (s.cmp !== undefined) q.set("cmp", String(Math.round(s.cmp)));
  if (s.split !== undefined) q.set("split", s.split.toFixed(2));
  if (s.horizon) q.set("h", String(s.horizon));
  if (s.view) q.set("view", s.view);
  if (s.rm) q.set("rm", "1");
  if (s.enter) q.set("enter", "1");
  const str = q.toString();
  return str ? `?${str}` : "";
}
