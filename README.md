# TERRA: planetary climate digital twin

A climate risk platform that opens as a scroll documentary. You come down from orbit through temperature, ocean and wildfire
chapters while the globe's material morphs from one dataset to the next, with winds and ocean currents advected on the GPU.
The story then hands over to the working product: scrub any year from 1950 to 2100 under three scenarios, dive to a coastal
city's regional profile, compare the present and the future with a draggable split, and export a one-page risk summary. Every
projection carries its ensemble spread, and every risk model is scored on years it never saw.

Built from blueprint 03 of the *Motion-First Interactive Product Engineering Build Book (Volume V)* as a **vertical slice**: the
section 17 demo scenario is built end to end on the book's stack. The parts that are not built are listed under
[Not built, and why](#not-built-and-why).

**The climate is synthetic.** Fields come from a generator in this repository. It has realistic shapes (polar amplification,
land warming faster than ocean, wet-get-wetter, subtropical drying, accelerating sea level), but it is not a climate model or
real data, and the numbers attached to real city names are not projections for those cities. The only outside data are the
Natural Earth land polygons (public domain), used for the land mask and coastlines.

- Live sandbox (static, runs in your browser): https://mrrishit909.github.io/projects/terra-climate-twin/demo/
- 2 min 34 s captioned recording of the scenario: [`docs/video/demo.mp4`](docs/video/demo.mp4)

## Run it

```bash
docker compose up --build -d --wait     # web :8451, API :8450, PostGIS :55450, OTel collector, generator
make test                               # 28 unit + API tests in Docker against a throwaway PostGIS
make e2e                                # 7 Playwright journeys against the static export (needs Google Chrome)
make load-test                          # concurrent clients on tiles, profiles, series and risk (start the API with RATE_LIMIT=1000000)
make seed | make reset | make record    # regenerate fixtures and reload / wipe and reseed / re-record the video
```

http://localhost:8451 is the same site as the public sandbox, built to read the catalog, region profiles and summaries from
the API. Demo tokens (local only): `coastal-analyst-demo` (operator), `coastal-viewer-demo` (viewer), and `city-planner-demo`
(a second tenant, used for isolation tests). For the static sandbox alone, run `npm ci && node data/simulators/generate.ts &&
npm run build -w @terra/web && node scripts/serve.ts` (port 8459).

## The demo, step by step (section 17)

1. **Enter from orbit.** The page opens 9 Earth radii out, with plain Earth and stars.
2. **Scroll through the chapters.** Each chapter moves the camera and morphs the globe's material to the next dataset (a
   value-space blend in the shader, not a layer swap). The flow drawn on top changes too.
   - **Temperature:** +1.03 °C global mean in 2024 against 1951–1980, with near-surface winds.
   - **Ocean:** sea-surface warming +0.87 °C and sea level +21 cm, with currents around the gyres.
   - **Wildfire weather on land:** 34.2 in 1990 rising to 36.7 in 2024.

   Reduced motion snaps to whole chapters and turns the particles off.
3. **Drag the year into the future scenario.** The worker computes integer years. Each is an ensemble of 10 members, about
   40–70 ms. The GPU blends the two years around the slider position, so the slider is continuous. On the high scenario in
   2090 the legend reads a global mean of +4.07 °C (10–90% across members: +3.52 to +4.62).
4. **Select a coastal city and dive to its regional profile.** The camera flies to the city (it is instant under reduced
   motion). The profile shows four hazard models with 80% intervals and 0–100 scores, their backtests, the city's driver
   series with its ensemble band, and a Web Mercator regional map. That map is resampled from the cube with land/sea-aware
   downscaling and drawn under Natural Earth coastlines. Miami, 2080–2099, high scenario:

   | Hazard | 1991–2020 | Projected (80%) | Score | Generator's truth |
   |---|---|---|---|---|
   | Extreme heat (days above the local 1951–1980 95th percentile) | 31.8 | 169 (110–274) | 84 | 296, outside the interval |
   | Coastal flooding (days per year) | 12.9 | 345 (168–365) | 96 | 331 |
   | Wildfire (% of hinterland burned) | 0.56 | 2.99 (1.68–5.74) | 84 | 2.96 |
   | Drought (months per year) | 2.98 | 10.5 (9.28–11.3) | 78 | 10.6 |

5. **Compare present vs future.** A screen-space split in the overlay shader shows 2024 on the left and the selected year on
   the right. The handle can be dragged or moved with the arrow keys, and its position is part of the deep link.
6. **Export a one-page risk summary:** a self-contained, printable HTML page watermarked as synthetic. The static site builds it
   in the browser; the Docker build downloads the same document from `GET /v1/regions/{id}/summary`.

State is in the URL. For example, `?y=2090&s=high&layer=sealevel&city=rotterdam&cmp=2024&split=0.62&h=2090` restores the year,
scenario, layer, city, compare split and horizon.

## What the models found (honest results)

Each hazard model is calibrated separately: a Poisson GLM with quasi-likelihood dispersion for heat and flooding, a lognormal
regression for wildfire, and a 12-trial binomial GLM for drought. Each is fitted to every city's synthetic observed record for
1950–2004 and scored on 2005–2024 (560 city-years each). The generator's true response functions are hidden from the models
and used only to judge them.

| Hazard | MAE model | MAE climatology | Skill | 80% interval caught (held out) | Truth inside 80% (all 336 projections) |
|---|---|---|---|---|---|
| Extreme heat | 12.6 | 17.6 | +0.28 | 72% | 225 / 336 |
| Coastal flooding | 1.93 | 2.59 | +0.25 | 87% | 272 / 336 |
| Wildfire | 0.644 | 0.625 | −0.03 | 73% | 267 / 336 |
| Drought | 0.912 | 1.104 | +0.17 | 93% | 295 / 336 |

- **Wildfire has no skill on the held-out years.** The warming signal is small next to year-to-year noise in 2005–2024, so a
  climatology does as well. The platform says so instead of hiding it.
- **The heat model's intervals are too narrow for the future.** The true response curves upward (a quadratic term). A
  log-linear model fitted to a past with about 1 °C of warming cannot see that, so the truth sits above the 80% interval in 109
  of 336 heat projections. The intervals cover ensemble spread and parameter uncertainty, not model-structure error. The summary
  states this.
- Flooding grows exponentially with sea level and reaches the 365-day cap in many high-scenario cities by 2090. That is why the
  city list ranks by the mean of the four scores rather than the highest one.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js + React UI<br/>store = source of truth] --> MO[packages/motion<br/>journey machine + tweens]
    MO --> R3F[React Three Fiber globe<br/>overlay shader, GPGPU particles, split]
    UI --> WK[climate worker<br/>ensembles, anomalies, city series]
    UI --> TEL[packages/telemetry]
  end
  UI -- static mode --> FX[(fixtures: land mask, coastlines,<br/>records, fits, projections)]
  UI -- api mode, packages/sdk --> API
  subgraph Docker
    API[Fastify API<br/>OpenAPI 3.1, tiles, idempotency,<br/>rate limits, audit] --> PG[(PostgreSQL 16 + PostGIS<br/>row-level security)]
    API --> OTEL[OTel collector]
    GEN[generator] --> FX
  end
  WK & API --> DOM[packages/domain<br/>cubes, tiles, downscaling, hazard models,<br/>backtests, anomalies, stories, summary]
```

| Piece | What it does |
|---|---|
| `packages/domain` | **Cubes:** every value is a pure function of (variable, year, scenario, member) on a 2.5° grid (144 × 72). Global trajectories per scenario reach +1.7, +2.9 and +4.7 °C in 2100. Spatial patterns are renormalised so the area mean follows the trajectory. Internal variability is AR(1) amplitudes on large-scale waves, per member. Member 0 is the single observed past; members 1–10 diverge after 2024. Sea level has a skewed ice-sheet tail in the high scenario. **Geo:** XYZ Web Mercator tile maths and resampling, Natural Earth rasterised to a land fraction, point-in-polygon, land/sea-aware bilinear downscaling (the downscaling interface). **Hazards:** hidden truth, synthetic observations (overdispersed counts, lognormal burned area, binomial drought months), IRLS GLMs, held-out backtests, 20-year-window projections over members × parameter draws, scores. **Anomalies:** "unusual for its year" means the departure from the forced signal divided by the 1951–1980 interannual spread, then connected regions. **Stories:** authored chapters as data. **Summary:** the one-page HTML. |
| `apps/web` | Next.js 16 static export. The intro chapters scroll over a persistent canvas. The overlay is RG half-float textures (value + defined) with palette textures: a two-year blend for continuous time, a layer morph and the compare split. Particles are ping-pong float render targets advected through a velocity texture and drawn as velocity-aligned streaks. Also: city rings with click-to-select (ray to sphere), regional Mercator map, list/table view, command palette, keyboard shortcuts, deep links, telemetry HUD, failure lab. |
| `apps/api` | One Fastify process. Routes: `GET /v1/catalog`, `GET /v1/tiles/{dataset}/{z}/{x}/{y}` (PNG via a 30-line zlib encoder, or JSON values), `GET /v1/regions?lon&lat` (PostGIS `ST_Contains` on 60 km city buffers), region profile / timeseries / summary, `POST /v1/scenarios` (versioned run: same inputs give the same result SHA-256), `GET /v1/scenarios/{id}/risk`, `POST /v1/compare`, `GET /v1/stories/{slug}`. Cross-cutting: bearer tokens with roles, row-level security per tenant, idempotency keys, a hash-chained audit log, rate limits with headers, `/metrics`, OpenTelemetry spans. |
| PostGIS | Section 5 tables: `datasets`, `regions` (MULTIPOLYGON 4326), `region_metrics`, `scenarios`, `risk_scores`, plus tenant_id etc. Built-in scenario families are rows with no tenant, readable by everyone; tenants' runs are visible only to them. |

## Motion system (sections 3, 9, 15)

- **Motion shows state.** Scroll position drives the camera and the dataset morph. The year drives the frame blend. Layer
  changes fade one dataset into the next. Selecting a city flies to it. Frames are requested by state effects, never from the
  render loop: an early version did that and stalled when a browser throttled `requestAnimationFrame`.
- **Reduced motion** (OS setting, toggle or `?rm=1`) disables camera dives and particles, snaps scroll chapters, and makes every
  transition instant. An e2e test checks each of these and that the numbers are still shown.
- **Pause** stops playback, particles and tweens. **List view** carries every number in tables and is the fallback without
  WebGL or after a lost GPU context. **Keyboard:** ← → years (Shift: ten), 1–6 layers, C compare, A anomalies, L list, M reduced
  motion, P pause, ⌘K search, Esc back.

## Verification

| Test | Result |
|---|---|
| Domain + motion (19, vitest) | Tile bounds and neighbour edges, pixel↔lon/lat round trips (500 random points, 10 zoom levels), tile pixels equal direct sampling. Interpolation property tests: hits integer years, stays between them, monotone (40 random cases). Ensemble mean follows each trajectory within 0.15 °C; land warms faster than ocean. GLMs recover known coefficients per family and flag overdispersion. Backtests run on held-out years. Fixtures reproduce from the pipeline. A planted anomaly region across the date line is found. The summary is escaped and watermarked. Coverage: 99% of statements (threshold 85%). |
| API (9, every JSON body validated against the published OpenAPI 3.1) | PNG and JSON tiles, plus 400 on tiles that do not exist; PostGIS lookup; authorization matrix (none, viewer, operator); idempotency replay and 409; a repeat run gives the same result hash; another tenant gets 404 on a run, and row-level security blocks a WHERE-less read and a cross-tenant insert; audit chain verified; trace id propagated; 429 with headers. |
| Playwright (7) | The section 17 walk (chapters by layer and flow, slider drag to 2090, city dive, split drag, export download and content, deep-link restore); reduced motion; keyboard only; cube-service outage with backoff and recovery; GPU context loss and recovery; first-interactive budget; visual baselines of three states (ocean chapter, compare split, Rotterdam region). |

The visual baselines are macOS renders, so `tests/e2e/visual.spec.ts` runs on macOS only and skips on Linux CI, where other system fonts and software WebGL change a few percent of the pixels. The frame-rate and load-time budgets in `tests/e2e/performance.spec.ts` depend on the hardware, so they are enforced on local macOS runs only; on CI the spec still runs and records them.

## Performance and observability

- **First interactive: 277 ms** from navigation to the first fully drawn frame. This is localhost, headless Chrome with Metal,
  so it does not include network time on a real connection; the budget is 3.5 s. 60 FPS, p95 frame 16.8–18.5 ms, 5–6 draw calls,
  54,528 triangles, 1.47 MB of JavaScript (uncompressed). One ensemble frame costs 40–130 ms in the worker; city series cost
  19 ms.
- **API load** (same machine, `docs/load-test.json`): 32 clients for 10 s gave 505 req/s, p50 55 ms, p95 114 ms, 0 errors.
  Profile and risk queries are the slowest routes (p95 127–131 ms).
- The browser sends `traceparent`; the API logs it, returns it in errors and exports HTTP and Postgres spans to the collector.

## Tradeoffs

- **Cubes are computed, not stored.** The generator is cheap enough (5 ms a field) to run in the browser and the API from the
  same code, so the public demo ships 0.9 MB of fixtures instead of gigabytes of Zarr. A real twin would read precomputed
  Zarr/COG chunks; the tile and frame interfaces are where that plugs in.
- **2.5° grid.** It is coarse enough to compute ten-member ensembles interactively. Coasts look blocky on land-only layers, and
  the regional map's detail comes from interpolation plus coastlines, not from information.
- **Three.js globe instead of CesiumJS, and a custom Mercator canvas instead of MapLibre/deck.gl.** No basemap or terrain
  service is needed and the demo runs offline. What is lost is real-world terrain and tiled imagery.
- **One API process** standing in for the nine listed services. They share one domain package.

## Not built, and why

- Real reanalysis, CMIP or observational data, and real downscaling: demo mode must run on redistributable fixtures, and real
  inputs would turn every number here into a claim about real places.
- CesiumJS, deck.gl, MapLibre, Zarr/COG/GeoParquet, Dask/Ray, ClickHouse/Timescale, CDN signed URLs, Kafka, Redis, MinIO: none
  is needed for this slice (see Tradeoffs).
- The local mail/notification sink: this blueprint's contract has no notifications.
- Terraform, Kubernetes, cloud deployment, canary rollout: there is no cloud account here. The deployment is the static export
  on GitHub Pages, and `.github/workflows/ci.yml` runs audit, type-check, unit with coverage, and Playwright.
- OIDC/SAML, MFA, billing and plans: demo tokens with roles stand in for identity.
- Custom-parameter scenarios (for example a warming multiplier): scenario runs are versioned selections of the three families.
- KTX2 textures, LOD tile streaming beyond the 1k/2k texture switch, WebGPU.
- Multi-host production load tests and chaos tests of the database.

## Layout

```
apps/web          Next.js site (story + platform), globe, worker, UI
apps/api          Fastify API, PostGIS migrations, seed, PNG tiles
packages/domain   climate cubes, geo/tiles, hazards, anomalies, stories, summary (+ tests)
packages/motion   state machines and tweens        packages/telemetry   frontend telemetry
packages/sdk      typed API client                 data/simulators      generator   data/sources  Natural Earth
tests/e2e         Playwright                       tests/performance    load test   infra  Dockerfiles, nginx, OTel
```
