// Failure: the climate-cube service goes down mid-session. The globe keeps its last frame, requests back off, recovery is automatic.
import { expect, test } from "@playwright/test";
import { drawing, probe, ready, state } from "./helpers.ts";
// Chrome on the Linux CI runner sometimes crashes the tab ("This page couldn't load") right after a WebGL context is
// lost on purpose; the app's own handler only flips a flag. On CI these tests get two retries and must still pass.
test.describe.configure({ retries: process.env.CI ? 2 : 0 });

test("cube service outage: keep the last frame, back off, recover", async ({ page }) => {
  await ready(page, "/?enter=1&y=2030");
  await drawing(page, "temperature");
  await page.getByRole("button", { name: /Failure lab/ }).click();
  await page.getByRole("menuitem", { name: "Cut the climate-cube service" }).click();
  await page.keyboard.press("Shift+ArrowRight"); // 2040: not cached
  await page.keyboard.press("Shift+ArrowRight"); // 2050
  await expect(page.getByRole("alert").filter({ hasText: "Climate-cube service unavailable" })).toBeVisible({ timeout: 10_000 });
  await expect.poll(async () => ((await state(page)).feed as { status: string }).status).toBe("retrying");
  expect((await probe(page)).opacity).toBeGreaterThan(0.99); // still drawing the last frame
  await page.getByRole("button", { name: /Failure lab/ }).click();
  await page.getByRole("menuitem", { name: "Restore the service" }).click();
  await expect(page.getByText(/Climate-cube service recovered/).first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => ((await state(page)).shown as { key: string }).key, { timeout: 15_000 }).toContain("temperature:2050");
});

test("GPU context loss: list view takes over, the globe comes back", async ({ page }) => {
  await ready(page, "/?enter=1");
  await page.evaluate(() => { const w = window as unknown as { __lose: WEBGL_lose_context }; w.__lose = document.querySelector<HTMLCanvasElement>(".globe canvas")!.getContext("webgl2")!.getExtension("WEBGL_lose_context")!; w.__lose.loseContext(); });
  await expect.poll(async () => (await state(page)).webgl).toBe("lost");
  await expect(page.getByRole("main", { name: "List view" })).toContainText("GPU context was lost");
  await page.evaluate(() => (window as unknown as { __lose: WEBGL_lose_context }).__lose.restoreContext());
  await expect.poll(async () => (await state(page)).webgl).toBe("ok");
});
