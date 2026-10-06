import { expect, type Page } from "@playwright/test";

type H = { state: () => Record<string, unknown>; probe: () => Record<string, unknown>; frames: { byKey: Map<string, unknown> }; telemetry: () => Record<string, unknown> };
export const state = (page: Page) => page.evaluate(() => {
  const h = (window as unknown as { __terra?: H }).__terra;
  if (!h) return { view: null, load: { status: "booting" } } as Record<string, unknown>;
  const s = h.state() as Record<string, unknown>;
  return { view: s.view, layer: s.layer, year: s.year, scenario: s.scenario, cityId: s.cityId, compare: s.compare, load: s.load, feed: s.feed, reduced: s.reduced, listView: s.listView, webgl: s.webgl, shown: s.shown, exported: s.exported, anomaly: s.anomaly };
});
export const probe = (page: Page) => page.evaluate(() => (window as unknown as { __terra: H }).__terra.probe());
export async function ready(page: Page, url = "/") {
  await page.goto(url);
  await expect.poll(async () => (await state(page)).load, { timeout: 30_000 }).toMatchObject({ status: "ready" });
}
/** wait until the globe is drawing a given layer, fully faded in */
export async function drawing(page: Page, layer: string) {
  await expect.poll(async () => { const p = await probe(page); return p.layer === layer && (p.morph as number) > 0.99 && (p.opacity as number) > 0.99; }, { timeout: 20_000 }).toBe(true);
}
