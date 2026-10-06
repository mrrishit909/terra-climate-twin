// Shaders and palettes. The data overlay samples two dataset slots (A -> B morph) and, in compare mode, a third slot on the right
// of a screen-space split. Textures are RG half-float: R = value, G = 1 where the variable is defined (so coasts blend smoothly).
import * as THREE from "three";
import { NX, NY, type Variable } from "@terra/domain";

import { RANGE, STOPS } from "@terra/domain";
export { RANGE };
/** CSS gradient for legends (same stops as the shader palette). */
export const cssGradient = (v: Variable | "anomaly") => `linear-gradient(90deg, ${STOPS[v].map(([t, c]) => `${c} ${t * 100}%`).join(", ")})`;

export function paletteTexture(v: Variable | "anomaly") {
  const n = 256, d = new Uint8Array(n * 4), st = STOPS[v], c = new THREE.Color(), a = new THREE.Color(), b = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    let k = 0; while (k < st.length - 2 && t > st[k + 1][0]) k++;
    const f = (t - st[k][0]) / (st[k + 1][0] - st[k][0]);
    c.copy(a.set(st[k][1])).lerp(b.set(st[k + 1][1]), Math.min(1, Math.max(0, f)));
    d.set([c.r * 255, c.g * 255, c.b * 255, 255], i * 4);
  }
  const tex = new THREE.DataTexture(d, n, 1, THREE.RGBAFormat);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Grid -> RG half-float texture (value, defined). */
export function gridTexture(g: Float32Array, tex?: THREE.DataTexture) {
  const d = (tex?.image.data as Uint16Array) ?? new Uint16Array(NX * NY * 2);
  for (let i = 0; i < NX * NY; i++) { const ok = Number.isFinite(g[i]); d[i * 2] = THREE.DataUtils.toHalfFloat(ok ? g[i] : 0); d[i * 2 + 1] = THREE.DataUtils.toHalfFloat(ok ? 1 : 0); }
  const t = tex ?? new THREE.DataTexture(d, NX, NY, THREE.RGFormat, THREE.HalfFloatType);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

/**
 * Overlay: the current layer is the value-space blend of two integer-year frames (A0, A1, uFrac) so the year slider is continuous;
 * a layer change fades from the previous layer's frame (B) with uMorph; compare mode draws frame C left of a screen-space split.
 */
export function overlayMaterial() {
  const blank = gridTexture(new Float32Array(NX * NY).fill(NaN));
  const v2 = (r: [number, number]) => ({ value: new THREE.Vector2(...r) });
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: {
      uA0: { value: blank }, uA1: { value: blank }, uB: { value: blank }, uC: { value: blank },
      uPalA: { value: paletteTexture("temperature") }, uPalB: { value: paletteTexture("temperature") },
      uRangeA: v2(RANGE.temperature), uRangeB: v2(RANGE.temperature),
      uFrac: { value: 0 }, uMorph: { value: 1 }, uOpacity: { value: 0 }, uSplit: { value: -1 }, uRes: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: /* glsl */ `varying vec2 vUv; varying vec3 vN; void main(){ vUv = uv; vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uA0, uA1, uB, uC, uPalA, uPalB; uniform vec2 uRangeA, uRangeB, uRes; uniform float uFrac, uMorph, uOpacity, uSplit;
      varying vec2 vUv; varying vec3 vN;
      vec2 val(sampler2D t) { vec2 s = texture2D(t, vUv).rg; float ok = clamp(s.g, 0.0, 1.0); return vec2(ok > 0.001 ? s.r / ok : 0.0, ok); }
      vec4 paint(vec2 v, sampler2D pal, vec2 r) { return vec4(texture2D(pal, vec2(clamp((v.x - r.x) / (r.y - r.x), 0.0, 1.0), 0.5)).rgb, v.y); }
      void main() {
        vec2 a0 = val(uA0), a1 = val(uA1);
        vec4 cur = paint(vec2(mix(a0.x, a1.x, uFrac), mix(a0.y, a1.y, uFrac)), uPalA, uRangeA);
        vec4 col = mix(paint(val(uB), uPalB, uRangeB), cur, uMorph);
        if (uSplit > 0.0 && gl_FragCoord.x / uRes.x < uSplit) col = paint(val(uC), uPalA, uRangeA);
        float rim = 0.75 + 0.25 * clamp(vN.z, 0.0, 1.0);
        gl_FragColor = vec4(col.rgb * rim, col.a * uOpacity * 0.72);
      }`,
  });
}

export function earthMaterial(day: THREE.Texture) {
  return new THREE.ShaderMaterial({
    uniforms: { uDay: { value: day } },
    vertexShader: /* glsl */ `varying vec2 vUv; varying vec3 vN; void main(){ vUv = uv; vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    // evenly lit (a data globe, not a photo of one moment), with gentle limb darkening for shape
    fragmentShader: /* glsl */ `uniform sampler2D uDay; varying vec2 vUv; varying vec3 vN; void main(){ vec3 c = texture2D(uDay, vUv).rgb; float l = 0.55 + 0.45 * pow(clamp(vN.z, 0.0, 1.0), 0.6); gl_FragColor = vec4(c * l * 1.1 + vec3(0.02, 0.04, 0.08), 1.0); }`,
  });
}

export function atmosphereMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `varying vec3 vN; varying vec3 vView; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal); vView = normalize(cameraPosition - w.xyz); gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `varying vec3 vN; varying vec3 vView; void main(){ float rim = pow(1.0 - abs(dot(vN, vView)), 3.0); gl_FragColor = vec4(vec3(0.35, 0.6, 1.0) * rim, rim * 0.7); }`,
  });
}

// ---------- GPU particle advection ----------
export const PARTICLE_UPDATE = /* glsl */ `
  uniform sampler2D uPos, uVel; uniform float uDt, uTime, uSpeed, uOcean;
  varying vec2 vUv;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  void main() {
    vec4 p = texture2D(uPos, vUv); // lon, lat (degrees), age, lifetime (s)
    vec2 vel = texture2D(uVel, vec2((p.x + 180.0) / 360.0, (p.y + 90.0) / 180.0)).xy;
    float c = max(0.15, cos(radians(p.y)));
    p.x += vel.x * uDt * uSpeed / (111320.0 * c);
    p.y += vel.y * uDt * uSpeed / 111320.0;
    p.x = mod(p.x + 180.0, 360.0) - 180.0;
    p.z += uDt;
    if (p.z > p.w || abs(p.y) > 84.0 || (uOcean > 0.5 && length(vel) < 0.003)) {
      float r1 = hash(vUv + uTime), r2 = hash(vUv.yx * 1.7 + uTime * 1.3);
      p = vec4(r1 * 360.0 - 180.0, degrees(asin(r2 * 2.0 - 1.0)), 0.0, 2.5 + 4.0 * hash(vUv * 3.1 + uTime));
    }
    gl_FragColor = p;
  }`;
/** Each particle is a short segment: the head at its position, the tail traced back along the local velocity (a streak). */
export const PARTICLE_VERT = /* glsl */ `
  uniform sampler2D uPos, uVel; uniform float uTrail; attribute vec2 ref; attribute float tail; varying float vA;
  void main() {
    vec4 p = texture2D(uPos, ref);
    vec2 vel = texture2D(uVel, vec2((p.x + 180.0) / 360.0, (p.y + 90.0) / 180.0)).xy;
    float c = max(0.15, cos(radians(p.y)));
    vec2 ll = p.xy - tail * uTrail * vec2(vel.x / c, vel.y);
    float lon = radians(ll.x), lat = radians(ll.y);
    vec3 pos = 1.006 * vec3(cos(lat) * cos(lon), sin(lat), -cos(lat) * sin(lon));
    vA = sin(3.14159 * clamp(p.z / p.w, 0.0, 1.0)) * (1.0 - 0.85 * tail);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }`;
export const PARTICLE_FRAG = /* glsl */ `uniform vec3 uColor; uniform float uAlpha; varying float vA; void main(){ gl_FragColor = vec4(uColor, vA * uAlpha); }`;

/** Unit-sphere direction for a lon/lat (matches three.js SphereGeometry's UV layout). */
export const dirOf = (lon: number, lat: number) => {
  const l = (lon * Math.PI) / 180, p = (lat * Math.PI) / 180;
  return new THREE.Vector3(Math.cos(p) * Math.cos(l), Math.sin(p), -Math.cos(p) * Math.sin(l));
};
export const lonLatOf = (v: THREE.Vector3): [number, number] => [(Math.atan2(-v.z, v.x) * 180) / Math.PI, (Math.asin(Math.max(-1, Math.min(1, v.y / v.length()))) * 180) / Math.PI];
