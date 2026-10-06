// Reduced motion: no camera dives, no particles, instant chapter states, same information. Keyboard-only operation. List view.
import { expect, test } from "@playwright/test";
import { probe, ready, state } from "./helpers.ts";

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("disables camera dives and particle effects, keeps every number", async ({ page }) => {
    await ready(page);
    expect((await state(page)).reduced).toBe(true);
    await page.getByLabel("Introduction").evaluate((el) => el.querySelectorAll("[data-chapter]")[1].scrollIntoView({ block: "center" }));
    await expect.poll(async () => (await state(page)).view).toBe("intro1");
    expect((await probe(page)).particles).toBe(false);
    await expect(page.getByText(/By 2024 the globe has warmed \d\.\d\d °C/)).toBeVisible();
    await page.getByLabel("Introduction").evaluate((el) => el.querySelectorAll("[data-chapter]")[4].scrollIntoView({ block: "center" }));
    await page.getByRole("button", { name: "Go to Miami in 2090" }).click();
    // the dive is instant: the next frames are already at the city
    await expect.poll(async () => (await probe(page)).camDistance as number, { timeout: 3000 }).toBeLessThan(1.8);
    expect((await probe(page)).particles).toBe(false);
    await expect(page.getByRole("complementary", { name: "Regional profile" })).toContainText("Extreme heat");
  });
});

test("keyboard only: years, layers, compare split, list view, back", async ({ page }) => {
  await ready(page, "/?enter=1");
  await expect.poll(async () => (await state(page)).view).toBe("explore");
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(async () => (await state(page)).year).toBe(2034);
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await state(page)).year).toBe(2033);
  await page.keyboard.press("6");
  await expect.poll(async () => (await state(page)).layer).toBe("sealevel");
  await page.keyboard.press("c");
  await expect.poll(async () => ((await state(page)).compare as { on: boolean }).on).toBe(true);
  await page.getByRole("slider", { name: "Compare split position" }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => ((await state(page)).compare as { split: number }).split).toBeCloseTo(0.45, 2);
  await page.locator("body").press("l");
  const list = page.getByRole("main", { name: "List view" });
  await expect(list.getByRole("table").first()).toContainText("High emissions (synthetic)");
  await expect(list).toContainText("Backtests, 2005–2024");
  await page.locator("body").press("Control+k");
  await page.getByPlaceholder(/Search cities/).fill("lagos");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await state(page)).cityId).toBe("lagos");
  await page.locator("body").press("Escape");
  await expect.poll(async () => (await state(page)).view).toBe("explore");
  const unnamed = await page.locator("button:visible").evaluateAll((bs) => bs.filter((b) => !(b.textContent ?? "").trim() && !b.getAttribute("aria-label")).length);
  expect(unnamed).toBe(0);
});
