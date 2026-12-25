// Blueprint 03, section 17: orbit -> temperature / ocean / wildfire chapters -> drag to a future year -> dive to a coastal city ->
// compare present and future with the split -> export a one-page risk summary.
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { drawing, probe, ready, state } from "./helpers.ts";

test("the TERRA demo scenario, end to end", async ({ page }) => {
  await ready(page);
  // 1. enter from orbit
  await expect(page.getByRole("heading", { name: "A planet you can scrub through time." })).toBeVisible();
  await expect.poll(async () => (await probe(page)).camDistance as number).toBeGreaterThan(8); // the first frame can land after the data
  // 2. scroll through the temperature, ocean and wildfire chapters: the globe's material morphs and the flow changes with them
  const intro = page.getByLabel("Introduction");
  const want = [[1, "temperature", "wind"], [2, "ocean", "currents"], [3, "wildfire", "wind"]] as const;
  for (const [n, layer, flow] of want) {
    await intro.evaluate((el, k) => el.querySelectorAll("[data-chapter]")[k].scrollIntoView({ block: "center" }), n);
    await expect.poll(async () => (await state(page)).view).toBe(`intro${n}`);
    await expect.poll(async () => { const p = await probe(page); return [p.layer, p.flow, p.particles]; }).toEqual([layer, flow, true]);
  }
  await expect(page.getByText(/Fire weather on land went from/)).toContainText("in 2024");
  await page.getByLabel("Introduction").evaluate((el) => el.querySelectorAll("[data-chapter]")[4].scrollIntoView({ block: "center" }));
  await page.getByRole("button", { name: "Open the risk platform" }).click();
  await expect.poll(async () => (await state(page)).view).toBe("explore");
  await drawing(page, "temperature");

  // 3. drag the year from the historical record into the future scenario; time interpolates continuously between frames
  const slider = page.getByRole("slider", { name: "Year" });
  const box = (await slider.boundingBox())!;
  await page.mouse.move(box.x + box.width * ((2024 - 1950) / 150), box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++) await page.mouse.move(box.x + box.width * ((2024 + (i * 66.3) / 20 - 1950) / 150), box.y + box.height / 2);
  await page.mouse.up();
  const y = (await state(page)).year as number;
  expect(y).toBeGreaterThan(2085); expect(y).toBeLessThan(2095);
  await page.getByLabel("Scenario").selectOption("high");
  await expect.poll(async () => ((await state(page)).shown as { key: string } | null)?.key ?? "").toContain(":high");
  await expect(page.getByLabel("Legend")).toContainText("ensemble 10–90%");
  const frac = (await probe(page)).frac as number;
  expect(frac).toBeCloseTo(y - Math.floor(y), 1);

  // 4. select a coastal city and dive to its regional profile
  await page.getByRole("complementary", { name: "Coastal cities" }).getByRole("button", { name: /Miami/ }).click();
  await expect.poll(async () => (await state(page)).view).toBe("region");
  await expect.poll(async () => (await probe(page)).camDistance as number, { timeout: 10_000 }).toBeLessThan(1.8);
  const profile = page.getByRole("complementary", { name: "Regional profile" });
  await expect(profile.getByRole("table")).toContainText("Coastal flooding");
  await expect(profile.getByRole("img", { name: /Regional map of Temperature around Miami/ })).toBeVisible();
  await expect(profile.getByText(/Temperature \(°C vs 1951–1980\) · 20\d\d: /)).toBeVisible({ timeout: 15_000 });

  // 5. compare present vs future with the draggable split
  await page.getByRole("button", { name: "Compare 2024" }).click();
  await expect.poll(async () => (await probe(page)).split).toBeCloseTo(0.5, 2);
  const grip = page.getByRole("slider", { name: "Compare split position" });
  const g = (await grip.boundingBox())!;
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2); await page.mouse.down();
  await page.mouse.move(g.x + g.width / 2 + 210, g.y + g.height / 2, { steps: 6 }); await page.mouse.up();
  await expect.poll(async () => (await probe(page)).split as number).toBeGreaterThan(0.6);
  await expect.poll(() => page.url()).toContain("cmp=2024");

  // 6. export a one-page risk summary
  const dl = page.waitForEvent("download");
  await profile.getByRole("button", { name: "Export one-page risk summary" }).click();
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/^terra-risk-miami-high-20\d0\.html$/);
  const html = readFileSync((await file.path())!, "utf8");
  expect(html).toContain("SYNTHETIC DEMO DATA");
  expect(html).toContain("Miami");
  for (const h of ["heat", "flood", "wildfire", "drought"]) expect(html).toContain(`<th>${h}</th>`);

  // deep link restores the compare view at the city
  const link = page.url().replace("http://127.0.0.1:8459", "");
  await ready(page, link);
  await expect.poll(async () => (await state(page)).view).toBe("region");
  await expect.poll(async () => ((await state(page)).compare as { on: boolean }).on).toBe(true);
});
