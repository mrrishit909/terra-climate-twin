"use client";
// The planet: Earth, the data overlay (dataset morphs and the present/future split), GPU-advected wind or ocean-current particles,
// city markers and a camera whose targets come from the current view. The canvas is a view of the store.
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { shortestAngle } from "@terra/motion";
import { NX, NY, type Scenario, type Variable } from "@terra/domain";
import { CHAPTERS, isIntro, type View } from "../journey.ts";
import { frameKey, frames, get, selectCity, set, useApp } from "../store.ts";
import { advance, introScroll, orchestrator, sceneProbe, telemetry } from "../runtime.ts";
import { PARTICLE_FRAG, PARTICLE_UPDATE, PARTICLE_VERT, RANGE, atmosphereMaterial, dirOf, earthMaterial, gridTexture, lonLatOf, overlayMaterial, paletteTexture } from "./materials.ts";

type Cam = [number, number, number, number, number, number]; // target xyz, distance, azimuth, elevation
const azOf = (lon: number) => ((lon + 90) * Math.PI) / 180;
const elOf = (lat: number) => (lat * Math.PI) / 180;
const INTRO: Cam[] = CHAPTERS.map((c) => [0, 0, 0, c.camera.distance, azOf(c.camera.lon), elOf(c.camera.lat)]);

function camTarget(view: View, f: number): Cam {
  if (isIntro(view)) {
    const i = Math.min(4, Math.floor(f)), t = f - i, a = INTRO[i], b = INTRO[Math.min(4, i + 1)], w = t * t * (3 - 2 * t);
    return a.map((x, k) => (k === 4 ? x + (shortestAngle(x, b[k]) - x) * w : k === 3 ? Math.exp(Math.log(x) * (1 - w) + Math.log(b[k]) * w) : x + (b[k] - x) * w)) as Cam;
  }
  const c = get().fx?.cities.find((x) => x.id === get().cityId);
  if (view === "region" && c) { const p = dirOf(c.lon, c.lat); return [p.x, p.y, p.z, 0.75, azOf(c.lon), elOf(c.lat) + 0.35]; }
  return [0, 0, 0, 3.2, (orchestrator.get("cam") as Cam | undefined)?.[4] ?? azOf(-40), 0.35];
}

function Stars() {
  const g = useMemo(() => {
    const n = 2500, pos = new Float32Array(n * 3);
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < n; i++) { const u = rnd() * 2 - 1, t = rnd() * 6.283, r = Math.sqrt(1 - u * u), R = 300 + rnd() * 300; pos.set([R * r * Math.cos(t), R * u, R * r * Math.sin(t)], i * 3); }
    return new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(pos, 3));
  }, []);
  return <points geometry={g}><pointsMaterial size={1.4} sizeAttenuation={false} color="#c8d3e6" transparent opacity={0.7} depthWrite={false} /></points>;
}

/** Keeps the overlay's textures in step with the store: two integer years for the current layer, the previous layer, the compare year. */
function Overlay({ low }: { low: boolean }) {
  const mat = useMemo(() => overlayMaterial(), []);
  const { size, gl } = useThree();
  const keys = useRef<Record<string, string>>({});
  const texs = useRef<Record<string, THREE.DataTexture>>({});
  const pal = useMemo(() => new Map<string, THREE.DataTexture>(), []);
  const palOf = (v: Variable | "anomaly") => { let p = pal.get(v); if (!p) { p = paletteTexture(v); pal.set(v, p); } return p; };
  const put = (name: "A0" | "A1" | "B" | "C", key: string, g: Float32Array | undefined) => {
    if (!g) return false;
    if (keys.current[name] !== key) { texs.current[name] = gridTexture(g, texs.current[name]); keys.current[name] = key; }
    mat.uniforms[`u${name}`].value = texs.current[name];
    return true;
  };
  const look = (which: "A" | "B", v: Variable | "anomaly") => { mat.uniforms[`uPal${which}`].value = palOf(v); (mat.uniforms[`uRange${which}`].value as THREE.Vector2).set(...RANGE[v]); };
  const frame = (v: Variable, y: number, s: Scenario) => frames.byKey.get(frameKey(v, y, s));
  const shownLayer = useRef<Variable | "anomaly" | null>(null);
  useFrame(() => {
    const s = get();
    mat.uniforms.uRes.value.set(size.width * gl.getPixelRatio(), size.height * gl.getPixelRatio());
    mat.uniforms.uSplit.value = -1;
    if (isIntro(s.view)) {
      // scroll morphs the material from one chapter's dataset to the next (B -> A with uMorph)
      const f = introScroll.f, i = Math.min(4, Math.floor(s.reduced ? Math.round(f) : f)), j = Math.min(4, i + 1), t = s.reduced ? 0 : f - i;
      const ca = CHAPTERS[i], cb = CHAPTERS[j], fa = frame(ca.layer, ca.year, "middle"), fb = frame(cb.layer, cb.year, "middle") ?? fa;
      if (put("B", `${ca.layer}:${ca.year}`, fa?.mean)) look("B", ca.layer);
      if (put("A0", `${cb.layer}:${cb.year}`, fb?.mean)) { put("A1", `${cb.layer}:${cb.year}`, fb?.mean); look("A", cb.layer); }
      mat.uniforms.uFrac.value = 0;
      mat.uniforms.uMorph.value = t * t * (3 - 2 * t);
      mat.uniforms.uOpacity.value = Math.min(1, Math.max(0, f - 0.3) * 1.5);
      shownLayer.current = t < 0.5 ? ca.layer : cb.layer;
      return;
    }
    mat.uniforms.uOpacity.value = 1;
    if (s.anomaly.on && frames.anomaly) {
      put("A0", `anomaly:${frames.version}`, frames.anomaly); put("A1", `anomaly:${frames.version}`, frames.anomaly); look("A", "anomaly");
      mat.uniforms.uFrac.value = 0; mat.uniforms.uMorph.value = 1; shownLayer.current = "anomaly";
      return;
    }
    const y0 = Math.floor(s.year), y1 = Math.min(2100, y0 + 1);
    const f0 = frame(s.layer, y0, s.scenario), f1 = frame(s.layer, y1, s.scenario) ?? f0;
    if (!f0) return; // keep showing what we have until the cube arrives
    if (shownLayer.current !== s.layer) {
      // layer change: the old layer's current frame becomes B and fades out
      const prev = keys.current.A0 ? frames.byKey.get(keys.current.A0) : undefined;
      if (prev && shownLayer.current && shownLayer.current !== "anomaly") { put("B", `prev:${prev.key}`, prev.mean); look("B", shownLayer.current); }
      orchestrator.set("morph", [0]); orchestrator.to("morph", [1], 700, "inOutSine");
      shownLayer.current = s.layer;
    }
    put("A0", f0.key, f0.mean); put("A1", f1!.key, f1!.mean); look("A", s.layer);
    mat.uniforms.uFrac.value = s.year - y0;
    mat.uniforms.uMorph.value = orchestrator.get("morph")?.[0] ?? 1;
    if (s.compare.on) {
      const fc = frame(s.layer, Math.round(s.compare.year), s.scenario);
      if (fc) { put("C", fc.key, fc.mean); mat.uniforms.uSplit.value = s.compare.split; }
    }
  });
  useFrame(() => { sceneProbe.layer = shownLayer.current ?? ""; sceneProbe.morph = mat.uniforms.uMorph.value; sceneProbe.frac = mat.uniforms.uFrac.value; sceneProbe.opacity = mat.uniforms.uOpacity.value; sceneProbe.split = mat.uniforms.uSplit.value; });
  return <mesh material={mat} scale={1.003} renderOrder={2}><sphereGeometry args={[1, low ? 96 : 160, low ? 48 : 80]} /></mesh>;
}

/** Wind or ocean-current particles advected on the GPU (ping-pong float render targets). Off under reduced motion. */
function Particles({ low }: { low: boolean }) {
  const { gl } = useThree();
  const N = low ? 64 : 128;
  const sim = useMemo(() => {
    const opts = { type: THREE.FloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false } as const;
    const rt = [new THREE.WebGLRenderTarget(N, N, opts), new THREE.WebGLRenderTarget(N, N, opts)];
    const init = new Float32Array(N * N * 4);
    for (let i = 0; i < N * N; i++) init.set([Math.random() * 360 - 180, (Math.asin(Math.random() * 2 - 1) * 180) / Math.PI, Math.random() * 4, 2.5 + Math.random() * 4], i * 4);
    const seedTex = new THREE.DataTexture(init, N, N, THREE.RGBAFormat, THREE.FloatType); seedTex.needsUpdate = true;
    const vel = new THREE.DataTexture(new Uint16Array(NX * NY * 2), NX, NY, THREE.RGFormat, THREE.HalfFloatType);
    vel.magFilter = vel.minFilter = THREE.LinearFilter; vel.wrapS = THREE.RepeatWrapping;
    const upd = new THREE.ShaderMaterial({ uniforms: { uPos: { value: seedTex }, uVel: { value: vel }, uDt: { value: 0 }, uTime: { value: 0 }, uSpeed: { value: 30000 }, uOcean: { value: 0 } }, vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }", fragmentShader: PARTICLE_UPDATE });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), upd), scene = new THREE.Scene(), cam = new THREE.Camera();
    scene.add(quad);
    const ref = new Float32Array(N * N * 4), tail = new Float32Array(N * N * 2);
    for (let i = 0; i < N * N; i++) { const u = ((i % N) + 0.5) / N, v = (Math.floor(i / N) + 0.5) / N; ref.set([u, v, u, v], i * 4); tail.set([0, 1], i * 2); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(N * N * 6), 3));
    geo.setAttribute("ref", new THREE.BufferAttribute(ref, 2));
    geo.setAttribute("tail", new THREE.BufferAttribute(tail, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2);
    const draw = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uPos: { value: seedTex }, uVel: { value: vel }, uTrail: { value: 0.35 }, uColor: { value: new THREE.Color("#ffffff") }, uAlpha: { value: 0.75 } }, vertexShader: PARTICLE_VERT, fragmentShader: PARTICLE_FRAG });
    return { rt, seedTex, vel, upd, scene, cam, geo, draw, flip: 0, primed: false, kind: "" };
  }, [N]);
  const pts = useRef<THREE.LineSegments>(null);
  useEffect(() => () => { sim.rt.forEach((r) => r.dispose()); }, [sim]);
  useFrame((st, dt) => {
    const s = get();
    const flow = isIntro(s.view) ? CHAPTERS[Math.min(4, Math.round(introScroll.f))].flow : s.layer === "ocean" || s.layer === "sealevel" ? "currents" : s.layer === "temperature" || s.layer === "wildfire" ? "wind" : null;
    const on = !!flow && !s.reduced && !s.motionPaused && !s.compare.on && !s.anomaly.on;
    if (pts.current) pts.current.visible = on;
    sceneProbe.particles = on; sceneProbe.flow = flow ?? "";
    if (!on || !flow) return;
    const f = flow === "wind" ? frames.wind : frames.currents;
    if (!f) return;
    if (sim.kind !== flow) {
      const d = sim.vel.image.data as Uint16Array;
      for (let i = 0; i < NX * NY; i++) { d[i * 2] = THREE.DataUtils.toHalfFloat(f.u[i]); d[i * 2 + 1] = THREE.DataUtils.toHalfFloat(f.v[i]); }
      sim.vel.needsUpdate = true; sim.kind = flow;
      sim.upd.uniforms.uSpeed.value = flow === "wind" ? 26000 : 260000;
      sim.upd.uniforms.uOcean.value = flow === "currents" ? 1 : 0;
      sim.draw.uniforms.uTrail.value = flow === "wind" ? 0.3 : 3.5; // degrees of tail per (m/s)
      (sim.draw.uniforms.uColor.value as THREE.Color).set(flow === "wind" ? "#ffffff" : "#8ff3ff");
    }
    const src = sim.primed ? sim.rt[sim.flip].texture : sim.seedTex, dst = sim.rt[1 - sim.flip];
    sim.upd.uniforms.uPos.value = src; sim.upd.uniforms.uDt.value = Math.min(0.05, dt); sim.upd.uniforms.uTime.value = st.clock.elapsedTime % 1000;
    const prev = gl.getRenderTarget();
    gl.setRenderTarget(dst); gl.render(sim.scene, sim.cam); gl.setRenderTarget(prev);
    sim.flip = 1 - sim.flip; sim.primed = true;
    sim.draw.uniforms.uPos.value = dst.texture;
  });
  return <lineSegments ref={pts as never} geometry={sim.geo} material={sim.draw} frustumCulled={false} renderOrder={3} />;
}

function Cities() {
  const fx = useApp((s) => s.fx);
  const cityId = useApp((s) => s.cityId);
  const geo = useMemo(() => {
    const cs = fx?.cities ?? [], pos = new Float32Array(cs.length * 3), sel = new Float32Array(cs.length);
    cs.forEach((c, i) => { const p = dirOf(c.lon, c.lat).multiplyScalar(1.008); pos.set([p.x, p.y, p.z], i * 3); sel[i] = c.id === cityId ? 1 : 0; });
    return new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(pos, 3)).setAttribute("sel", new THREE.BufferAttribute(sel, 1));
  }, [fx, cityId]);
  const mat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: "attribute float sel; varying float vS; void main(){ vS = sel; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = sel > 0.5 ? 16.0 : 9.0; }",
    fragmentShader: "varying float vS; void main(){ float r = length(gl_PointCoord - 0.5); float ring = smoothstep(0.5, 0.42, r) * smoothstep(0.24, 0.32, r); if (ring < 0.05 && r > 0.15) discard; gl_FragColor = vec4(vS > 0.5 ? vec3(1.0, 0.85, 0.3) : vec3(1.0), max(ring, smoothstep(0.15, 0.05, r))); }",
  }), []);
  return <points geometry={geo} material={mat} renderOrder={4} />;
}

function Rig() {
  const { camera, gl } = useThree();
  const drag = useRef<{ x: number; y: number; moved: number } | null>(null);
  const last = useRef<View | null>(null);
  useEffect(() => {
    const el = gl.domElement;
    const down = (e: PointerEvent) => { drag.current = { x: e.clientX, y: e.clientY, moved: 0 }; };
    const move = (e: PointerEvent) => {
      if (!drag.current || isIntro(get().view)) return;
      const c = (orchestrator.get("cam") ?? camTarget("explore", 0)) as Cam, dx = e.clientX - drag.current.x, dy = e.clientY - drag.current.y;
      drag.current = { x: e.clientX, y: e.clientY, moved: drag.current.moved + Math.abs(dx) + Math.abs(dy) };
      const k = 0.004 * Math.min(1, c[3] / 3);
      orchestrator.set("cam", [c[0], c[1], c[2], c[3], c[4] - dx * k, Math.max(-1.45, Math.min(1.45, c[5] + dy * k))]);
    };
    const up = (e: PointerEvent) => {
      const d = drag.current; drag.current = null;
      if (!d || d.moved > 4 || isIntro(get().view)) return;
      // click: ray to the unit sphere -> lon/lat -> nearest city within 800 km
      const r = el.getBoundingClientRect(), ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
      const hit = ray.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), 1), new THREE.Vector3());
      if (!hit) return;
      const [lon, lat] = lonLatOf(hit), cs = get().fx?.cities ?? [];
      let best: string | null = null, bd = 800;
      for (const c of cs) { const dd = 6371 * dirOf(c.lon, c.lat).angleTo(dirOf(lon, lat)); if (dd < bd) { bd = dd; best = c.id; } }
      if (best) selectCity(best);
    };
    const wheel = (e: WheelEvent) => {
      if (isIntro(get().view)) return;
      e.preventDefault();
      const c = (orchestrator.get("cam") ?? camTarget("explore", 0)) as Cam;
      orchestrator.set("cam", [c[0], c[1], c[2], Math.max(0.3, Math.min(12, c[3] * Math.exp(e.deltaY * 0.001))), c[4], c[5]]);
    };
    el.addEventListener("pointerdown", down); window.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("wheel", wheel, { passive: false });
    return () => { el.removeEventListener("pointerdown", down); window.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("wheel", wheel); };
  }, [gl, camera]);
  useFrame((_, dt) => {
    const s = get();
    orchestrator.policy.reduced = s.reduced; orchestrator.policy.paused = s.motionPaused;
    orchestrator.tick(Math.min(100, dt * 1000));
    advance(dt * 1000);
    telemetry.frame(performance.now());
    if (isIntro(s.view)) orchestrator.set("cam", camTarget(s.view, s.reduced ? Math.round(introScroll.f) : introScroll.f));
    else if (last.current !== s.view || (s.view === "region" && orchestrator.get("cityFor")?.[0] !== cityIndex())) {
      const from = (orchestrator.get("cam") as Cam | undefined) ?? camTarget(s.view, 0), to = camTarget(s.view, 0);
      to[4] = shortestAngle(from[4], to[4]);
      orchestrator.to("cam", to, s.view === "region" ? 2000 : 1400);
      orchestrator.set("cityFor", [cityIndex()]);
    }
    last.current = s.view;
    const [tx, ty, tz, d, az, el] = (orchestrator.get("cam") ?? INTRO[0]) as Cam;
    sceneProbe.camDistance = Math.hypot(tx + d * Math.cos(el) * Math.sin(az), ty + d * Math.sin(el), tz + d * Math.cos(el) * Math.cos(az)); sceneProbe.camTarget = [tx, ty, tz]; sceneProbe.frames++;
    camera.position.set(tx + d * Math.cos(el) * Math.sin(az), ty + d * Math.sin(el), tz + d * Math.cos(el) * Math.cos(az));
    camera.lookAt(tx, ty, tz);
  });
  return null;
}
const cityIndex = () => get().fx?.cities.findIndex((c) => c.id === get().cityId) ?? -1;

function Telemetry() {
  const { gl } = useThree();
  useEffect(() => {
    requestAnimationFrame(() => telemetry.mark("sceneLoadMs", performance.now()));
    const el = gl.domElement;
    const lost = (e: Event) => { e.preventDefault(); telemetry.contextLost(); set({ webgl: "lost" }); };
    const restored = () => set({ webgl: "ok" });
    el.addEventListener("webglcontextlost", lost); el.addEventListener("webglcontextrestored", restored);
    const iv = setInterval(() => { const i = gl.info; telemetry.sample({ calls: i.render.calls, triangles: i.render.triangles, points: i.render.points, geometries: i.memory.geometries, textures: i.memory.textures, programs: i.programs?.length ?? 0 }, NX * NY); }, 500);
    const fl = setInterval(() => telemetry.flush(), 30000);
    return () => { clearInterval(iv); clearInterval(fl); el.removeEventListener("webglcontextlost", lost); el.removeEventListener("webglcontextrestored", restored); };
  }, [gl]);
  return null;
}

function Earth({ low }: { low: boolean }) {
  const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  const mats = useMemo(() => {
    const day = new THREE.TextureLoader().load(`${base}/textures/earth-day-${low ? "1k" : "2k"}.jpg`);
    day.colorSpace = THREE.SRGBColorSpace; day.anisotropy = 4;
    return { earth: earthMaterial(day), atmo: atmosphereMaterial() };
  }, [base, low]);
  return (
    <>
      <mesh material={mats.earth}><sphereGeometry args={[1, low ? 96 : 160, low ? 48 : 80]} /></mesh>
      <mesh material={mats.atmo} scale={1.03}><sphereGeometry args={[1, 64, 32]} /></mesh>
    </>
  );
}

export default function Globe() {
  const low = typeof window !== "undefined" && (window.innerWidth < 700 || (navigator.hardwareConcurrency ?? 8) <= 4);
  return (
    <Canvas className="globe" aria-hidden dpr={[1, low ? 1.5 : 2]} gl={{ antialias: !low, powerPreference: "high-performance", preserveDrawingBuffer: true }}
      camera={{ fov: 40, near: 0.01, far: 2000, position: [0, 0, 9] }}
      onCreated={({ gl, scene, camera }) => { gl.setClearColor("#03050a"); const t0 = performance.now(); gl.compile(scene, camera); telemetry.mark("shaderCompileMs", performance.now() - t0); }}>
      <Telemetry />
      <Stars />
      <Earth low={low} />
      <Overlay low={low} />
      <Particles low={low} />
      <Cities />
      <Rig />
    </Canvas>
  );
}
