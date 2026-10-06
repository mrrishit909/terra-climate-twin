// Records the TERRA demo scenario as a captioned video (docs/video/demo.webm -> mp4 with ffmpeg). Drives the static export served by
// scripts/serve.ts on :8459. Captions are an overlay injected for the recording only.
import { chromium, type Page } from "@playwright/test";
import { mkdirSync, renameSync } from "node:fs";

const url = process.env.URL ?? "http://127.0.0.1:8459/";
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
mkdirSync("docs/video", { recursive: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir: "docs/video", size: { width: 1280, height: 720 } }, acceptDownloads: true });
const page = await ctx.newPage();
const wait = (ms: number) => page.waitForTimeout(ms);
async function caption(p: Page, text: string, ms = 3500) {
  await p.evaluate((t) => {
    let el = document.getElementById("rec-caption");
    if (!el) { el = document.createElement("div"); el.id = "rec-caption"; el.style.cssText = "position:fixed;left:50%;bottom:96px;transform:translateX(-50%);z-index:99;max-width:820px;padding:10px 16px;border-radius:10px;background:rgba(3,5,10,.88);border:1px solid #5ef2c2;color:#e6ebf2;font:15px/1.4 system-ui;text-align:center;pointer-events:none"; document.body.appendChild(el); }
    el.textContent = t;
  }, text);
  await wait(ms);
}
const st = () => page.evaluate(() => (window as unknown as { __terra: { state: () => Record<string, unknown> } }).__terra.state());

await page.goto(url);
await page.waitForFunction(() => (window as unknown as { __terra?: { state: () => { load: { status: string } } } }).__terra?.state().load.status === "ready", null, { timeout: 60_000 });
await caption(page, "TERRA: a planetary climate digital twin on synthetic climate cubes, 1950 to 2100, computed in your browser.", 5000);
const intro = page.getByLabel("Introduction");
const toChapter = async (k: number) => { await intro.evaluate((el, i) => { const c = el.querySelectorAll<HTMLElement>("[data-chapter]")[i]; el.scrollTo({ top: c.offsetTop + c.offsetHeight / 2 - el.clientHeight / 2, behavior: "smooth" }); }, k); await wait(1800); };
await caption(page, "Scrolling comes down from orbit. The globe's material morphs into the temperature anomaly; streaks are winds advected on the GPU.", 200);
await toChapter(1); await wait(7000);
await caption(page, "The ocean chapter: sea-surface warming, with ocean currents circling the subtropical gyres.", 200);
await toChapter(2); await wait(7000);
await caption(page, "Wildfire weather on land: highest in the subtropical dry belts and boreal summers.", 200);
await toChapter(3); await wait(7000);
await caption(page, "2090 under the middle scenario. Every projection carries its ensemble spread.", 200);
await toChapter(4); await wait(6000);
await page.getByRole("button", { name: "Open the risk platform" }).click();
await caption(page, "The story hands over to the risk platform: same globe, now with layers, scenarios, cities and a continuous year scrubber.", 4500);
await page.getByLabel("Scenario").selectOption("high");
await page.getByRole("button", { name: "Play", exact: true }).click();
await caption(page, "Playing the years: the GPU blends between yearly frames, so time moves continuously. High-emissions scenario.", 14000);
await page.getByRole("button", { name: "Pause", exact: true }).click();
await page.getByRole("button", { name: "2024", exact: true }).click();
const box = (await page.getByRole("slider", { name: "Year" }).boundingBox())!;
const xAt = (y: number) => box.x + (box.width * (y - 1950)) / 150;
await page.mouse.move(xAt(2024), box.y + box.height / 2); await page.mouse.down();
await page.mouse.move(xAt(2090), box.y + box.height / 2, { steps: 60 }); await page.mouse.up();
await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
for (let y = Math.round((await st()).year as number); y !== 2090; y += y > 2090 ? -1 : 1) await page.keyboard.press(y > 2090 ? "ArrowLeft" : "ArrowRight");
await caption(page, "Dragged to 2090. The legend reports the global mean with the 10–90% range across ten ensemble members.", 4500);
await page.getByRole("radio", { name: "Sea level" }).click();
await caption(page, "Switching dataset morphs the material from temperature to sea level instead of swapping layers.", 4000);
await page.getByRole("complementary", { name: "Coastal cities" }).getByRole("button", { name: /Miami/ }).click();
await caption(page, "Selecting a coastal city dives the camera to its region and opens the profile.", 7000);
await caption(page, "Each hazard model was calibrated on 1950–2004 and scored on 2005–2024. Wildfire shows no skill over climatology; the panel says so.", 9000);
await page.getByRole("checkbox", { name: /show the generator/ }).check();
await caption(page, "The generator's hidden truth: the heat model's interval misses it, because the fitted shape is gentler than the real response.", 9000);
await page.getByRole("complementary", { name: "Regional profile" }).evaluate((el) => el.scrollTo({ top: 520, behavior: "smooth" }));
await caption(page, "The regional view resamples the cube onto Web Mercator with coastlines, the same way the tile service does.", 7500);
await page.getByRole("button", { name: "Compare 2024" }).click();
await caption(page, "Compare: the split shader shows 2024 on the left and the selected year on the right.", 3000);
const grip = page.getByRole("slider", { name: "Compare split position" });
const g = (await grip.boundingBox())!;
await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2); await page.mouse.down();
await page.mouse.move(g.x - 200, g.y + g.height / 2, { steps: 25 }); await page.mouse.move(g.x + 150, g.y + g.height / 2, { steps: 25 }); await page.mouse.up();
await caption(page, "Drag the handle to sweep between present and future.", 6500);
const dl = page.waitForEvent("download");
await page.getByRole("button", { name: "Export one-page risk summary" }).click();
await dl;
await caption(page, "Export: a one-page risk summary for the city, scenario and horizon, watermarked as synthetic.", 4500);
await page.getByRole("button", { name: "Compare 2024" }).click();
await page.getByRole("button", { name: /Failure lab/ }).click();
await page.getByRole("menuitem", { name: "Cut the climate-cube service" }).click();
await page.keyboard.press("Escape").catch(() => {});
await page.getByRole("radio", { name: "Drought" }).click();
await caption(page, "Failure: the climate-cube service goes down. The globe keeps its last frame and the client retries with backoff.", 9000);
await page.getByRole("button", { name: /Failure lab/ }).click();
await page.getByRole("menuitem", { name: "Restore the service" }).click();
await page.getByText(/Climate-cube service recovered/).first().waitFor({ timeout: 40_000 });
await caption(page, "Service back: the requested frame arrives and the drought layer fades in.", 4500);
await page.locator("body").press("l");
await caption(page, "Every number is also in tables: the list view works without WebGL or motion.", 7000);
await page.locator("body").press("l");
await page.locator("body").press("m");
await caption(page, "Reduced motion: no camera dives and no particles; states change instantly and the information stays.", 4500);
await caption(page, "Synthetic data throughout. Code, tests and the write-up: github.com/mrrishit909/terra-climate-twin.", 4500);
console.log(JSON.stringify(await page.evaluate(() => (window as unknown as { __terra: { telemetry: () => unknown } }).__terra.telemetry())));
const v = page.video();
await ctx.close(); await browser.close();
if (v) renameSync(await v.path(), "docs/video/demo.webm");
console.log("wrote docs/video/demo.webm");
