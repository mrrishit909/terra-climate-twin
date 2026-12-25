// Section 16 budget: first interactive <= 3.5 s on broadband desktop. Measured here on localhost with a real GPU, so the network
// part of "broadband" is not in it; the number is the page's own cost (parse, worker start, first cube, first frame).
import { expect, test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { probe, state } from "./helpers.ts";

test("first interactive within 3.5 s; frame and FPS costs recorded", async ({ page }) => {
  const t0 = Date.now();
  await page.goto("/?enter=1&y=2060&s=high");
  await expect.poll(async () => { const s = await state(page); const p = s.load ? await probe(page).catch(() => null) : null; return !!(s.shown && p && (p.opacity as number) > 0.99); }, { timeout: 10_000, intervals: [50] }).toBe(true);
  const firstInteractive = Date.now() - t0;
  // keep the year moving for 3 s and measure the render cost
  await page.getByRole("button", { name: "Play" }).click();
  await page.waitForTimeout(3000);
  const tel = await page.evaluate(() => (window as unknown as { __terra: { telemetry: () => Record<string, unknown> } }).__terra.telemetry());
  const js = await page.evaluate(() => performance.getEntriesByType("resource").filter((r) => r.name.endsWith(".js")).reduce((s, r) => s + (r as PerformanceResourceTiming).encodedBodySize, 0));
  mkdirSync("docs", { recursive: true });
  writeFileSync("docs/performance-e2e.json", JSON.stringify({ firstInteractiveMs: firstInteractive, ...tel, jsBytes: js, note: "headless Chrome (Metal), localhost" }, null, 1));
  if (process.env.CI) test.info().annotations.push({ type: "skipped on CI", description: "Frame rate and load time depend on the hardware: CI draws WebGL in software on a shared runner, so these budgets are measured and enforced on local macOS runs." });
  else {
    expect(firstInteractive).toBeLessThan(3500);
    expect(tel.fps as number).toBeGreaterThan(20);
  }
});
