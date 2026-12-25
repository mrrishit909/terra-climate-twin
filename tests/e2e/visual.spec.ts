// Visual regression on key motion states: a chapter's dataset at rest, the present/future split, the regional dive.
import { expect, test } from "@playwright/test";
import { drawing, probe, ready, state } from "./helpers.ts";

test.use({ reducedMotion: "reduce" }); // particles off and transitions instant, so each state is deterministic

test("ocean chapter, compare split, regional profile", async ({ page }) => {
  test.skip(process.platform !== "darwin", "Baselines are macOS renders: Linux CI substitutes other system fonts and draws WebGL with software GL, so a few percent of the pixels differ. Run this spec locally on macOS.");
  await ready(page);
  await page.getByLabel("Introduction").evaluate((el) => el.querySelectorAll("[data-chapter]")[2].scrollIntoView({ block: "center" }));
  await expect.poll(async () => (await probe(page)).layer).toBe("ocean");
  await page.waitForTimeout(800);
  await expect(page).toHaveScreenshot("chapter-ocean.png", { mask: [page.locator(".chapter p")] });
  await ready(page, "/?y=2090&s=high&layer=temperature&cmp=2024&split=0.5&enter=1&rm=1");
  await drawing(page, "temperature");
  await expect.poll(async () => (await probe(page)).split).toBeCloseTo(0.5, 2);
  await page.waitForTimeout(600);
  await expect(page).toHaveScreenshot("compare-split.png", { mask: [page.locator(".legend-box"), page.locator(".panel")] });
  await ready(page, "/?y=2050&s=middle&layer=sealevel&city=rotterdam&h=2050&enter=1&rm=1");
  await expect.poll(async () => (await state(page)).view).toBe("region");
  await drawing(page, "sealevel");
  await page.waitForTimeout(800);
  await expect(page.locator("canvas").first()).toHaveScreenshot("region-rotterdam.png");
});
