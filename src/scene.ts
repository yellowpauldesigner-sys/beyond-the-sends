// KEMET — the single persistent WebGL scene.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { buildLayout, Layout, mulberry32 } from './layout';
import { sampleCamera, SUN_AZ, SUN_EL, TEMPLE_Z, unhold, CUT_UNHELD } from './camera';
import { Fbm, makeRelief, makeSandMacro, makeSandNormal, makeStone } from './textures';

export interface Quality {
  name: 'high' | 'medium' | 'low';
  courses: number; shadow: number; maxDpr: number; bloom: boolean; msaa: number; tex: number; dust: number; segs: number;
}

const PRESETS: Record<string, Quality> = {
  high: { name: 'high', courses: 44, shadow: 4096, maxDpr: 2, bloom: true, msaa: 4, tex: 1024, dust: 1500, segs: 6 },
  medium: { name: 'medium', courses: 36, shadow: 2048, maxDpr: 1.5, bloom: true, msaa: 2, tex: 1024, dust: 900, segs: 5 },
  low: { name: 'low', courses: 30, shadow: 1024, maxDpr: 1.5, bloom: false, msaa: 0, tex: 512, dust: 400, segs: 4 },
};

export function pickQuality(): Quality {
  const mobile = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 560;
  let tier = mobile ? 'low' : 'high';
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    const r = ext ? String(gl!.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
    if (!mobile && /Intel|Mali|Adreno|PowerVR/i.test(r) && !/Arc/i.test(r)) tier = 'medium';
    if (/SwiftShader|llvmpipe|Software/i.test(r)) tier = 'low';
    const lose = gl && gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
  } catch { /* keep default */ }
  if ((globalThis as any).__KEMET_CAPTURE__) tier = 'high';
  return PRESETS[tier];
}

const SUN = new THREE.Vector3(-Math.cos(SUN_EL) * Math.sin(SUN_AZ), Math.sin(SUN_EL), Math.cos(SUN_EL) * Math.cos(SUN_AZ)).normalize();
const HAZE = new THREE.Color('#dcc3a2');
const FOG_D0 = 0.0027;
// [p, density] — interpolated in log space
const FOG_KEYS: [number, number][] = [[1.06, FOG_D0], [1.135, 0.2], [1.185, 0.2], [1.24, 0.0056], [1.32, 0.0056], [1.4, FOG_D0]];

// ───────────────────────── Shader chunks ─────────────────────────
const BLOCK_PARS = /* glsl */ `
attribute vec3 aPosA; attribute vec3 aPosF; attribute vec3 aPosC;
attribute vec4 aQuatA; attribute vec4 aQuatC;
attribute vec4 aSize; attribute vec4 aTime; attribute vec4 aMisc; attribute vec2 aRel;
uniform float uP; uniform float uT; uniform float uCalm;
uniform vec3 uRayO; uniform vec3 uRayD; uniform float uPush;
vec3 qrot(vec4 q, vec3 v){ return v + 2.0*cross(q.xyz, cross(q.xyz, v) + q.w*v); }
vec4 qmul(vec4 a, vec4 b){ return vec4(a.w*b.xyz + b.w*a.xyz + cross(a.xyz, b.xyz), a.w*b.w - dot(a.xyz, b.xyz)); }
vec4 qslerp(vec4 a, vec4 b, float t){
  float d = dot(a, b);
  if (d < 0.0) { b = -b; d = -d; }
  if (d > 0.9995) return normalize(mix(a, b, t));
  float th = acos(d);
  return (sin((1.0 - t)*th)*a + sin(t*th)*b) / sin(th);
}
float kE2;
void kemetBlock(out vec3 kPos, out vec4 kQuat, out vec3 kSize){
  float t1 = clamp((uP - aTime.x)/aTime.y, 0.0, 1.0);
  float t2 = clamp((uP - aTime.z)/aTime.w, 0.0, 1.0);
  float e1 = t1 < 0.5 ? 4.0*t1*t1*t1 : 1.0 - pow(-2.0*t1 + 2.0, 3.0)*0.5;          // weightless release
  float e2 = t2 < 0.5 ? 2.0*t2*t2 : 1.0 - pow(-2.0*t2 + 2.0, 4.0)*0.5;             // heavy, decelerating settle
  kE2 = e2;
  float seed = aMisc.x;
  float fl = e1*(1.0 - e2);
  vec3 ax = normalize(vec3(sin(seed*37.1), cos(seed*91.7)*0.6, sin(seed*57.3 + 1.3)));
  float ang = (0.22 + 0.5*fract(seed*7.31))*(fract(seed*3.7) > 0.5 ? 1.0 : -1.0);
  // travelling wave through the suspended field — time keeps it alive, scroll pushes it along
  float wph = uT*0.85 + uP*46.0;
  float wk = aPosF.x*0.085 + aPosF.z*0.05;
  float w1 = sin(wk - wph);
  float w2 = sin(aPosF.z*0.11 - aPosF.y*0.07 + wph*0.63 + seed*1.5);
  float spin = fract(seed*3.7) > 0.5 ? 1.0 : -1.0;
  ang += (sin(uT*0.16 + seed*40.0)*0.09 + spin*uT*0.11 + w1*0.38)*uCalm;
  vec4 qF = qmul(aQuatA, vec4(ax*sin(ang*0.5), cos(ang*0.5)));
  vec4 q = qslerp(aQuatA, qF, e1);
  q = qslerp(q, aQuatC, smoothstep(0.0, 0.78, t2));
  vec3 outA = qrot(aQuatA, vec3(0.0, 0.0, 1.0));
  vec3 c1 = aPosA + vec3(0.0, aMisc.w, 0.0) + outA*1.6;
  vec3 pAF = mix(mix(aPosA, c1, e1), mix(c1, aPosF, e1), e1);
  vec3 outC = qrot(aQuatC, vec3(0.0, 0.0, -1.0));
  vec3 c2 = aPosC + outC*(2.0 + 3.0*fract(seed*5.1)) + vec3(0.0, 2.5 + 4.0*fract(seed*9.7), 0.0);
  vec3 pFC = mix(mix(aPosF, c2, e2), mix(c2, aPosC, e2), e2);
  vec3 drift = vec3(sin(uT*0.21 + seed*61.0), sin(uT*0.17 + seed*23.0), cos(uT*0.19 + seed*47.0))*0.4*uCalm;
  vec3 wave = vec3(0.9*w2, 2.5*w1 + 0.8*w2, 1.4*cos(wk - wph))*uCalm;
  kPos = (t2 > 0.0 ? pFC : pAF) + (drift + wave)*fl;
  // the cursor parts the weightless stones — a cone around the pointer ray, scaled by weightlessness
  vec3 rv = kPos - uRayO;
  float rt = max(dot(rv, uRayD), 0.0);
  vec3 rd = rv - uRayD*rt;
  float rl = length(rd);
  float rr = 9.0 + rt*0.2;                      // a broad field that grows with depth
  float rs = clamp(rl/rr, 0.0, 1.0);
  float rf = (1.0 - rs)*(1.0 - rs)*fl*uPush;    // soft shoulder: neighbours bunch up, they never cross
  vec3 rn = rd/max(rl, 0.001);
  kPos += rn*rf*rr*0.14 + uRayD*rf*rr*0.1;      // stones part around the cursor and are pressed back
  float ra = rf*0.7;                           // …and roll away from it as they go
  q = qmul(vec4(normalize(cross(uRayD, rn) + vec3(0.0, 0.0001, 0.0))*sin(ra*0.5), cos(ra*0.5)), q);
  kPos.y += fl*max(0.0, 2.0 - kPos.y);   // weightless stones never dip into the sand
  kQuat = q;
  kSize = vec3(mix(aSize.x, aSize.w, smoothstep(0.0, 1.0, e2)), aSize.y, aSize.z);
}
`;

// Hologram reveal: the scene is first drawn as a blue, gridded projection that sweeps outward from the
// pyramid, then a second front turns the projection into the real materials.
const HOLO_PARS = /* glsl */ `
uniform float uHoloOn; uniform vec2 uHoloF; uniform vec3 uHoloBg; uniform vec3 uHoloLine; uniform vec3 uHoloEdge; uniform float uHoloGain; uniform mat4 uCamM; uniform float uHoloT;
float holoLine(float v){ float f = fwidth(v); return (1.0 - smoothstep(0.0, 1.6*f, abs(fract(v - 0.5) - 0.5)))*(1.0 - smoothstep(0.22, 0.5, f)); }
vec3 holoMix(vec3 col, float dn, float g, float y){
  float build = 1.0 - smoothstep(uHoloF.x - 0.07, uHoloF.x, dn);
  float real = 1.0 - smoothstep(uHoloF.y - 0.12, uHoloF.y, dn);
  float lum = clamp(dot(col, vec3(0.3, 0.59, 0.11))*uHoloGain, 0.0, 1.0);
  float scan = 0.5 + 0.5*sin(y*4.0 - uHoloT*2.6);
  vec3 h = mix(uHoloBg*0.74, mix(uHoloBg, uHoloLine, 0.42), lum);
  h = mix(h, uHoloLine, g*(0.5 + 0.22*scan));
  float front = smoothstep(uHoloF.x - 0.07, uHoloF.x - 0.015, dn)*(1.0 - smoothstep(uHoloF.x - 0.015, uHoloF.x, dn));
  float front2 = smoothstep(uHoloF.y - 0.12, uHoloF.y - 0.03, dn)*(1.0 - smoothstep(uHoloF.y - 0.03, uHoloF.y, dn));
  h = mix(uHoloBg, h, build);
  h = mix(h, uHoloEdge, clamp(front*0.85 + front2*0.4*g, 0.0, 1.0));
  return mix(h, col, real);
}
vec3 holoWorld(vec3 col, vec3 viewPos, float grid){
  vec3 wp = (uCamM*vec4(-viewPos, 1.0)).xyz;
  float dn = clamp(length(wp.xz)/420.0, 0.0, 1.0) + sin(wp.x*0.21)*sin(wp.z*0.17)*0.015;
  float g = max(max(holoLine(wp.x/grid), holoLine(wp.z/grid)), holoLine(wp.y/grid));
  return holoMix(col, dn, g, wp.y);
}
`;
const HOLO_STD = `if (uHoloOn > 0.5) gl_FragColor.rgb = holoWorld(gl_FragColor.rgb, vViewPosition, GRID);\n#include <dithering_fragment>`;

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main(){ vDir = position; vec4 p = modelViewMatrix*vec4(position, 0.0); gl_Position = projectionMatrix*vec4(p.xyz, 1.0); gl_Position.z = gl_Position.w; }
`;
const SKY_FRAG = /* glsl */ `
HOLO_PARS_HERE
uniform float uHazeMix; uniform vec3 uSun; uniform vec3 uHorizon; uniform vec3 uMid; uniform vec3 uZenith; uniform vec3 uGlow; uniform vec3 uCloud; uniform float uT;
varying vec3 vDir;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7)))*43758.5453); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0 - 2.0*f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++){ s += a*vn(p); p = p*2.03 + 7.1; a *= 0.5; } return s; }
void main(){
  vec3 d = normalize(vDir);
  float h = max(d.y, 0.0);
  vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.2, h));
  col = mix(col, uZenith, smoothstep(0.12, 0.7, h));
  float sd = max(dot(d, uSun), 0.0);
  float az = max(dot(normalize(d.xz + vec2(1e-5)), normalize(uSun.xz)), 0.0);
  col += uGlow*(pow(sd, 5.0)*0.5 + pow(sd, 48.0)*1.4 + pow(az, 3.0)*exp(-h*9.0)*0.35);
  col += vec3(1.0, 0.86, 0.66)*smoothstep(0.99955, 0.9998, sd)*30.0;
  // high, thin evening cloud streaks
  vec2 cp = vec2(atan(d.z, d.x)*2.6, d.y*11.0 - uT*0.003);
  float c = fbm(cp*vec2(1.0, 2.2) + fbm(cp*0.7)*1.5);
  float cm = smoothstep(0.5, 0.82, c)*smoothstep(0.035, 0.16, h)*(1.0 - smoothstep(0.3, 0.62, h));
  col = mix(col, uCloud*(0.75 + 0.6*pow(sd, 3.0)), cm*0.42);
  col = mix(uHorizon, col, smoothstep(-0.01, 0.012, d.y));
  col = mix(col, uHorizon, uHazeMix);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  if (uHoloOn > 0.5) {
    float hg = max(holoLine(atan(d.z, d.x)*5.7296), holoLine(asin(clamp(d.y, -1.0, 1.0))*7.64))*0.45;
    gl_FragColor.rgb = holoMix(gl_FragColor.rgb, 0.97 + 0.55*max(d.y, 0.0), hg, d.y*120.0);
  }
}
`.replace('HOLO_PARS_HERE', HOLO_PARS);

const DUST_VERT = /* glsl */ `
attribute vec4 aEv; // t0, duration, seed, size   (duration < 0 → ambient mote)
attribute vec3 aDir;
uniform float uP; uniform float uT; uniform float uScale; uniform vec3 uCam; uniform vec3 uBox;
varying float vA; varying float vS;
void main(){
  vec3 p; float size; float a;
  vS = aEv.z;
  if (aEv.y < 0.0) {
    vec3 q = position + vec3(uT*0.55, sin(uT*0.23 + aEv.z*50.0)*0.5, uT*0.2 + cos(uT*0.19 + aEv.z*31.0)*0.4);
    p = mod(q - uCam + uBox*0.5, uBox) - uBox*0.5 + uCam;
    p.y = abs(p.y) + 0.1;
    size = aEv.w; a = 0.5 + 0.5*sin(uT*0.7 + aEv.z*90.0);
    vec3 e = abs(p - uCam)/(uBox*0.5);
    a *= 1.0 - smoothstep(0.75, 1.0, max(e.x, max(e.y, e.z)));
  } else {
    float t = (uP - aEv.x)/aEv.y;
    float on = step(0.0, t)*step(t, 1.0);
    t = clamp(t, 0.0, 1.0);
    float e = 1.0 - (1.0 - t)*(1.0 - t);
    p = position + aDir*e + vec3(sin(uT*0.4 + aEv.z*30.0), sin(uT*0.31 + aEv.z*11.0)*0.5, cos(uT*0.37 + aEv.z*17.0))*0.22*t;
    size = aEv.w*(0.45 + 1.7*t);
    a = on*sin(3.14159*pow(t, 0.6))*(aEv.w > 2.5 ? 0.95 : 0.6);
  }
  vec4 mv = modelViewMatrix*vec4(p, 1.0);
  gl_Position = projectionMatrix*mv;
  float px = size*uScale/max(0.2, -mv.z);
  gl_PointSize = min(px, aEv.y < 0.0 ? 5.0 : 480.0);
  vA = a*clamp(px*0.8, 0.0, 1.0)*smoothstep(0.4, 2.5, -mv.z);
}
`;
const DUST_FRAG = /* glsl */ `
uniform vec3 uColor; uniform float uOpacity;
varying float vA; varying float vS;
void main(){
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float s = smoothstep(0.5, 0.05, d);
  float n = 0.78 + 0.22*sin(c.x*11.0 + vS*40.0)*sin(c.y*9.0 + vS*17.0) + 0.12*sin((c.x + c.y)*23.0 + vS*7.0);
  gl_FragColor = vec4(uColor*(0.9 + 0.2*(0.5 - c.y)), s*s*vA*uOpacity*n);
  if (gl_FragColor.a < 0.002) discard;
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const SHAFT_VERT = /* glsl */ `
varying vec3 vL; varying vec3 vN;
void main(){ vL = position; vN = normal; gl_Position = projectionMatrix*modelViewMatrix*vec4(position, 1.0); }
`;
const SHAFT_FRAG = /* glsl */ `
uniform float uOpacity; uniform vec3 uColor; uniform vec3 uHalf;
varying vec3 vL; varying vec3 vN;
void main(){
  if (abs(vN.x) > 0.5) discard;
  float along = vL.x/(2.0*uHalf.x) + 0.5;
  float across = abs(vN.y) > 0.5 ? abs(vL.z)/uHalf.z : abs(vL.y)/uHalf.y;
  float a = (1.0 - smoothstep(0.35, 1.0, across))*pow(clamp(1.0 - along, 0.0, 1.0), 1.3)*smoothstep(0.0, 0.06, along);
  gl_FragColor = vec4(uColor, a*uOpacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// ───────────────────────── Geometry ─────────────────────────
function hash3(x: number, y: number, z: number, s: number) {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + s * 19.19) * 43758.5453;
  return n - Math.floor(n);
}

function vnoise3(x: number, y: number, z: number, s: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  let fx = x - xi, fy = y - yi, fz = z - zi;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const h = (a: number, b: number, c: number) => hash3(xi + a, yi + b, zi + c, s);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  return l(l(l(h(0, 0, 0), h(1, 0, 0), fx), l(h(0, 1, 0), h(1, 1, 0), fx), fy), l(l(h(0, 0, 1), h(1, 0, 1), fx), l(h(0, 1, 1), h(1, 1, 1), fx), fy), fz);
}
const fbm3 = (x: number, y: number, z: number, s: number) => vnoise3(x, y, z, s) * 0.6 + vnoise3(x * 2.1, y * 2.1, z * 2.1, s + 7) * 0.28 + vnoise3(x * 4.3, y * 4.3, z * 4.3, s + 13) * 0.12;

/**
 * A weathered ashlar block (unit size): arrises worn to an uneven radius, knocked-off corners,
 * faces that are no longer quite flat. Normals are smoothed across the welded surface.
 */
function makeBlockGeometry(seed: number, segs: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1, segs, segs, segs);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const nor = g.attributes.normal as THREE.BufferAttribute;
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const rnd = mulberry32(seed * 977 + 13);
  const perFace = (segs + 1) * (segs + 1);
  const chips: { c: THREE.Vector3; n: THREE.Vector3; k: number; r: number }[] = [];
  const nChips = 3 + Math.floor(rnd() * 3);
  for (let i = 0; i < nChips; i++) {
    const c = new THREE.Vector3(rnd() < 0.5 ? -0.5 : 0.5, rnd() < 0.5 ? -0.5 : 0.5, rnd() < 0.5 ? -0.5 : 0.5);
    if (rnd() < 0.45) c.setComponent(Math.floor(rnd() * 3), (rnd() - 0.5) * 0.7); // some chips sit on an edge, not a corner
    const n = c.clone().normalize().add(new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(0.6)).normalize();
    chips.push({ c, n, k: 0.05 + rnd() * 0.11, r: 0.28 + rnd() * 0.2 });
  }
  const p = new THREE.Vector3(), q = new THREE.Vector3(), n = new THREE.Vector3(), dlt = new THREE.Vector3();
  const keys: string[] = new Array(pos.count);
  const S = seed * 31.7;
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    n.fromBufferAttribute(nor, i);
    keys[i] = Math.round(p.x * 1000) + '_' + Math.round(p.y * 1000) + '_' + Math.round(p.z * 1000);
    const o = p.clone();
    // denser grid toward the edges, where the erosion happens
    for (const a of ['x', 'y', 'z'] as const) { const v = p[a]; if (Math.abs(v) < 0.499) p[a] = Math.sign(v) * 0.5 * Math.pow(Math.abs(v) * 2, 0.72); }
    // rounded box with a radius that wanders along the arrises
    const r = 0.05 + 0.075 * vnoise3(o.x * 2.3 + S, o.y * 2.3, o.z * 2.3, seed);
    const inner = 0.5 - r;
    q.set(THREE.MathUtils.clamp(p.x, -inner, inner), THREE.MathUtils.clamp(p.y, -inner, inner), THREE.MathUtils.clamp(p.z, -inner, inner));
    dlt.subVectors(p, q);
    if (dlt.lengthSq() > 1e-10) { n.copy(dlt).normalize(); p.copy(q).addScaledVector(n, r); }
    // knocked-off corners and edge spalls
    for (const ch of chips) {
      const dist = dlt.subVectors(p, ch.c).dot(ch.n) + ch.k;
      if (dist > 0 && o.distanceTo(ch.c) < ch.r) p.addScaledVector(ch.n, -dist * (0.75 + 0.5 * vnoise3(o.x * 7 + S, o.y * 7, o.z * 7, seed + 5)));
    }
    // faces no longer flat: broad undulation + lumps
    const lump = (fbm3(o.x * 2.6 + S, o.y * 2.6, o.z * 2.6, seed + 3) - 0.5) * 0.052 + (vnoise3(o.x * 9 + S, o.y * 9, o.z * 9, seed + 9) - 0.5) * 0.018;
    p.addScaledVector(n, lump);
    pos.setXYZ(i, p.x, p.y, p.z);
    uv.setX(i, uv.getX(i) + 2 * Math.floor(i / perFace));
  }
  // smooth normals across coincident vertices (the box is built from six separate faces)
  const acc = new Map<string, THREE.Vector3>();
  const idx = g.index!;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), fn = new THREE.Vector3();
  for (let t = 0; t < idx.count; t += 3) {
    const i0 = idx.getX(t), i1 = idx.getX(t + 1), i2 = idx.getX(t + 2);
    a.fromBufferAttribute(pos, i0); b.fromBufferAttribute(pos, i1); c.fromBufferAttribute(pos, i2);
    fn.subVectors(b, a).cross(dlt.subVectors(c, a)); // area-weighted
    for (const i of [i0, i1, i2]) { let v = acc.get(keys[i]); if (!v) { v = new THREE.Vector3(); acc.set(keys[i], v); } v.add(fn); }
  }
  for (let i = 0; i < pos.count; i++) { n.copy(acc.get(keys[i])!).normalize(); nor.setXYZ(i, n.x, n.y, n.z); }
  return g;
}

function qrotJS(q: ArrayLike<number>, o: number, v: number[]): number[] {
  const x = q[o], y = q[o + 1], z = q[o + 2], w = q[o + 3];
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}

// ───────────────────────── Scene ─────────────────────────
export class KemetScene {
  renderer!: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(30, 1.6, 0.3, 4000);
  composer: EffectComposer | null = null;
  layout!: Layout;
  uniforms = {
    uP: { value: 0 }, uT: { value: 0 }, uCalm: { value: 1 },
    uRayO: { value: new THREE.Vector3() }, uRayD: { value: new THREE.Vector3(0, 0, -1) }, uPush: { value: 0 },
    uTexScale: { value: 4.2 }, uRelScale: { value: 16 }, uRelStrength: { value: 5.5 },
    uRelief: { value: null as THREE.Texture | null },
  };
  holoU = {
    uHoloOn: { value: 1 }, uHoloF: { value: new THREE.Vector2(0, 0) }, uHoloBg: { value: new THREE.Color() }, uHoloLine: { value: new THREE.Color() },
    uHoloEdge: { value: new THREE.Color() }, uHoloGain: { value: 1.3 }, uCamM: { value: new THREE.Matrix4() }, uHoloT: this.uniforms.uT,
  };
  private holoT = 0;
  private sun!: THREE.DirectionalLight;
  private sky!: THREE.Mesh;
  private hall!: THREE.PointLight;
  private dust!: THREE.Points;
  private shaftMat!: THREE.ShaderMaterial;
  private shafts = new THREE.Group();
  loadMs = 0;
  private clock = new THREE.Clock();
  private progress = 0;
  private pointer = new THREE.Vector2();
  private pointerS = new THREE.Vector2();
  private pointerF = new THREE.Vector2();   // sprung follower, drives the stone repulsion
  private pointerV = new THREE.Vector2();
  private pushTarget = 0;
  private ray = new THREE.Vector3();
  private cam = { pos: [0, 0, 0], tgt: [0, 0, 0], fov: 30 };
  private tgt = new THREE.Vector3();
  private dpr = 1;
  private dprCeil = 2;
  private ema = 16;
  private frames = 0;
  private lastRaise = 0;
  private raisedAt = -1;
  private running = false;
  private reduced = false;
  exposure = { value: 1 };
  /** Clean-plate capture: fixed time, no parallax, renders one tile of a 1440×900 frame. */
  capture: { p: number; tile: number } | null = null;

  constructor(private canvas: HTMLCanvasElement, public q: Quality) {}

  async init(onProgress: (f: number) => void, reduced: boolean) {
    this.reduced = reduced;
    const t0 = performance.now();
    this.uniforms.uCalm.value = reduced ? 0 : 1;
    const q = this.q;
    const renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: q.msaa === 0, powerPreference: 'high-performance', alpha: false, stencil: false });
    this.renderer = renderer;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x6395c2, 1);
    this.dprCeil = Math.min(window.devicePixelRatio || 1, q.maxDpr);
    this.dpr = this.dprCeil;
    const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    onProgress(0.05);

    // Textures
    const stone = await makeStone(q.tex, aniso, (f) => onProgress(0.05 + f * 0.45));
    const sandN = makeSandNormal(512, aniso); onProgress(0.56); await new Promise((r) => setTimeout(r, 0));
    const sandMacro = makeSandMacro(256);
    onProgress(0.6); await new Promise((r) => setTimeout(r, 0));
    const relief = makeRelief(q.name === 'high' ? 4096 : 2048, aniso);
    this.uniforms.uRelief.value = relief;
    onProgress(0.66); await new Promise((r) => setTimeout(r, 0));

    // Layout
    this.layout = buildLayout(q.courses);
    onProgress(0.74); await new Promise((r) => setTimeout(r, 0));

    this.scene.fog = new THREE.FogExp2(HAZE.getHex(), FOG_D0);
    this.buildSky();
    this.buildLights();
    this.buildGround(sandN, sandMacro, stone, relief);
    onProgress(0.78); await new Promise((r) => setTimeout(r, 0));
    this.buildBlocks(stone);
    onProgress(0.82); await new Promise((r) => setTimeout(r, 0));
    this.buildDust();
    this.buildShafts();
    onProgress(0.86); await new Promise((r) => setTimeout(r, 0));

    if (q.msaa > 0 || q.bloom) {
      const size = renderer.getDrawingBufferSize(new THREE.Vector2());
      const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: q.msaa });
      const composer = new EffectComposer(renderer, rt);
      composer.addPass(new RenderPass(this.scene, this.camera));
      if (q.bloom && !(globalThis as any).__KEMET_CAPTURE__) composer.addPass(new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.16, 0.7, 1.05));
      composer.addPass(new OutputPass());
      this.composer = composer;
    }
    this.initHolo();
    this.setHolo(0);
    this.resize();
    this.update(0);
    try { await renderer.compileAsync(this.scene, this.camera); } catch { /* falls back to lazy compile */ }
    onProgress(0.95);
    this.render();
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    onProgress(1);
    this.loadMs = performance.now() - t0;
    console.info('[KEMET] scene ready in ' + Math.round(this.loadMs) + ' ms');
  }

  private buildSky() {
    const lin = (hex: string) => new THREE.Color(hex);
    const mat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
      uniforms: {
        uSun: { value: SUN }, uHorizon: { value: HAZE.clone() }, uMid: { value: lin('#a3abb0') }, uZenith: { value: lin('#56708c') },
        uHazeMix: { value: 0 }, ...this.holoU, uGlow: { value: lin('#ffbe7d') }, uCloud: { value: lin('#f1cfae') }, uT: this.uniforms.uT,
      },
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(100, 48, 24), mat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    this.scene.add(this.sky);
  }

  private buildLights() {
    const sun = new THREE.DirectionalLight(0xffd7ab, 4.3);
    sun.castShadow = true;
    sun.shadow.mapSize.set(this.q.shadow, this.q.shadow);
    const c = sun.shadow.camera;
    c.left = -88; c.right = 88; c.top = 88; c.bottom = -88; c.near = 10; c.far = 560;
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.07;
    this.scene.add(sun, sun.target);
    this.sun = sun;
    this.scene.add(new THREE.HemisphereLight(0xc6d2e0, 0xb8956a, 1.6));
    // warm glow held inside the hypostyle hall
    this.hall = new THREE.PointLight(0xffb070, 0, 46, 1.5);
    this.hall.position.set(0, 7.5, TEMPLE_Z - 30);
    this.scene.add(this.hall);
  }

  private buildGround(sandN: THREE.Texture, macro: THREE.Texture, stone: { albedo: THREE.Texture; normal: THREE.Texture }, relief: THREE.Texture) {
    const SIZE = 2400, SEG = 280;
    const g = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
    g.rotateX(-Math.PI / 2);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const dunes = new Fbm(4, 4, 91), micro = new Fbm(40, 3, 17);
    const groundH = (x: number, z: number) => {
      const u = x / SIZE + 0.5, v = z / SIZE + 0.5;
      const dist = Math.hypot(x, Math.max(0, Math.abs(z - 55) - 175));
      const m = THREE.MathUtils.smoothstep(dist, 62, 250);
      const ridged = 1 - Math.abs(dunes.at(u, v) * 2 - 1);
      return (ridged * 0.6 + dunes.at(u + 0.31, v + 0.17) * 0.4 - 0.32) * 34 * m + micro.at(u, v) * 0.24 * (1 + 3 * m);
    };
    for (let i = 0; i < pos.count; i++) pos.setY(i, groundH(pos.getX(i), pos.getZ(i)));
    g.computeVertexNormals();
    sandN.repeat.set(SIZE / 6.5, SIZE / 6.5);
    macro.repeat.set(3, 3);
    const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color('#d8bb92'), map: macro, normalMap: sandN, normalScale: new THREE.Vector2(1.5, 1.5), roughness: 0.92, metalness: 0 });
    const holo = (grid: string) => (sh: any) => {
      Object.assign(sh.uniforms, this.holoU);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\n${HOLO_PARS}`).replace('#include <dithering_fragment>', HOLO_STD.replace('GRID', grid));
    };
    mat.onBeforeCompile = holo('8.0');
    mat.customProgramCacheKey = () => 'kemet-sand';
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    this.buildMonuments(stone, relief, groundH, holo);
  }

  /** The rest of the necropolis: neighbouring pyramids in the haze, an obelisk, a ruined colonnade. Static set dressing. */
  private buildMonuments(stone: { albedo: THREE.Texture; normal: THREE.Texture }, relief: THREE.Texture, groundH: (x: number, z: number) => number, holo: (grid: string) => (sh: any) => void) {
    const rnd = mulberry32(4107), TS = 4.2, M4 = new THREE.Matrix4(), E = new THREE.Euler(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), ONE = new THREE.Vector3(1, 1, 1);
    const at = (x: number, y: number, z: number, ry = 0, rx = 0, rz = 0) => M4.compose(V.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), ONE).clone();
    // a box whose top can be narrower than its base; uv in stone-texture units, uv1 in relief-map units
    const slab = (w0: number, d0: number, w1: number, d1: number, h: number) => {
      const g = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
      const p = g.attributes.position as THREE.BufferAttribute, uv = g.attributes.uv as THREE.BufferAttribute;
      const ou = rnd() * 9, ov = rnd() * 9, uv1 = new Float32Array(uv.count * 2);
      for (let i = 0; i < p.count; i++) {
        const top = p.getY(i) > 0, f = Math.floor(i / 6);
        p.setXYZ(i, p.getX(i) * (top ? w1 : w0), (p.getY(i) + 0.5) * h, p.getZ(i) * (top ? d1 : d0));
        const fw = f < 2 ? d0 : w0, fh = f === 2 || f === 3 ? d0 : h;
        uv1[i * 2] = 0.37 + (uv.getX(i) - 0.5) * fw / 16; uv1[i * 2 + 1] = uv.getY(i) * fh / 16 + 0.11;
        uv.setXY(i, uv.getX(i) * fw / TS + ou, uv.getY(i) * fh / TS + ov);
      }
      g.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
      g.computeVertexNormals();
      return g;
    };
    const drum = (r0: number, r1: number, h: number) => {
      const g = new THREE.CylinderGeometry(r1, r0, h, 14, 1).toNonIndexed();
      g.translate(0, h / 2, 0);
      const uv = g.attributes.uv as THREE.BufferAttribute, ou = rnd() * 9;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 6.28 * r0 / TS + ou, uv.getY(i) * h / TS + ou);
      g.setAttribute('uv1', new THREE.BufferAttribute(new Float32Array(uv.count * 2), 2));
      return g;
    };
    type Part = [THREE.BufferGeometry, THREE.Matrix4, number?];   // geometry, placement, ground level under it
    // Ground haze: every monument dissolves into blown sand toward its foot, more so with distance.
    const haze = (fall: string, base: (sh: any) => void) => (sh: any) => {
      base(sh);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aH; varying float vH;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvH = aH;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vH;')
        .replace('#include <fog_fragment>', `#include <fog_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, exp(-max(vH, 0.0)/${fall})*0.94*smoothstep(90.0, 300.0, vFogDepth));`);
    };
    const merge = (parts: Part[]) => {
      let n = 0; for (const [g] of parts) n += g.attributes.position.count;
      const P = new Float32Array(n * 3), N = new Float32Array(n * 3), T = new Float32Array(n * 2), T1 = new Float32Array(n * 2), H = new Float32Array(n);
      let o = 0;
      for (const [g, m, y0] of parts) {
        g.applyMatrix4(m);
        for (let i = 0, c = g.attributes.position.count; i < c; i++) H[o + i] = g.attributes.position.getY(i) - (y0 ?? 0);
        P.set(g.attributes.position.array, o * 3); N.set(g.attributes.normal.array, o * 3); T.set(g.attributes.uv.array, o * 2); T1.set(g.attributes.uv1.array, o * 2);
        o += g.attributes.position.count; g.dispose();
      }
      const out = new THREE.BufferGeometry();
      out.setAttribute('position', new THREE.BufferAttribute(P, 3)); out.setAttribute('normal', new THREE.BufferAttribute(N, 3));
      out.setAttribute('uv', new THREE.BufferAttribute(T, 2)); out.setAttribute('uv1', new THREE.BufferAttribute(T1, 2)); out.setAttribute('aH', new THREE.BufferAttribute(H, 1));
      return out;
    };
    const seat = (x: number, z: number, r: number) => Math.min(groundH(x, z), groundH(x - r, z - r), groundH(x + r, z - r), groundH(x - r, z + r), groundH(x + r, z + r));

    // — neighbouring pyramids: stepped courses, worn apex, half-claimed by the dunes. Thinner haze than the scene's, so they still read.
    const farMat = new THREE.MeshStandardMaterial({ map: stone.albedo, color: new THREE.Color('#d9c4a3'), roughness: 1, metalness: 0 });
    const holoFar = holo('16.0');
    farMat.onBeforeCompile = haze('7.0', (sh: any) => { holoFar(sh); sh.vertexShader = sh.vertexShader.replace('#include <fog_vertex>', 'vFogDepth = -mvPosition.z*0.7;'); });
    farMat.customProgramCacheKey = () => 'kemet-far';
    const far: Part[] = [];
    const pyramid = (x: number, z: number, hgt: number, yaw: number, worn = 0.06) => {
      const base = hgt * 1.57, n = Math.max(14, Math.round(hgt / 1.9)), ch = hgt / n, y0 = seat(x, z, base * 0.4) - 1.5;
      for (let i = 0; i < n; i++) {
        const t = i / n; if (t > 1 - worn) break;
        const w = base * (1 - t) * (1 + (rnd() - 0.5) * 0.02), w1 = Math.max(0.5, w - base / n * 0.35);
        far.push([slab(w, w, w1, w1, ch * 1.02), at(x, y0 + i * ch, z, yaw), groundH(x, z)]);
      }
    };
    pyramid(170, -275, 50, 0.42); pyramid(-132, -205, 23, 0.3, 0.1); pyramid(-165, -232, 15, 0.3, 0.14); pyramid(-98, -228, 12, 0.3, 0.2);
    pyramid(-380, -560, 80, 0.5); pyramid(290, -700, 92, 0.3); pyramid(-120, -900, 64, 0.6); pyramid(480, -470, 36, 0.2, 0.1);
    this.scene.add(new THREE.Mesh(merge(far), farMat));

    // — close by: a standing obelisk, a ruined colonnade, fallen stones
    const near: Part[] = [];
    const rubble = (x: number, z: number, s: number) => near.push([slab(s * (1 + rnd()), s * (0.7 + rnd() * 0.6), s * (1 + rnd()), s * (0.7 + rnd() * 0.6), s * (0.6 + rnd() * 0.5)), at(x, groundH(x, z) - s * 0.28, z, rnd() * 6.28, (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.5)]);
    const CX = 48, CZ = -102, STEP = 6.4, standing = [1, 1, 1, 0.42, 1, 1, 0.2, 0.62];
    standing.forEach((k, i) => {
      const x = CX + i * STEP, z = CZ + (rnd() - 0.5) * 0.3, y = groundH(x, z) - 0.3, hgt = 12.5 * k;
      near.push([drum(2.15, 2.0, 0.9), at(x, y, z)]);
      near.push([drum(1.5, k === 1 ? 1.34 : 1.5 - 0.16 * k, hgt), at(x, y + 0.9, z, rnd() * 6, k === 1 ? 0 : 0.02)]);
      if (k === 1) {
        near.push([drum(1.36, 2.5, 2.3), at(x, y + 0.9 + hgt, z)]);
        near.push([slab(2.7, 2.7, 2.7, 2.7, 0.8), at(x, y + 3.2 + hgt, z)]);
      } else {                                   // its upper drums lie where they fell
        near.push([drum(1.42, 1.38, 3.2 + rnd() * 2), at(x + 2 + rnd() * 3, y + 1.1, z + 5 + rnd() * 5, rnd() * 6.28, Math.PI / 2 - 0.06)]);
        rubble(x - 2 + rnd() * 4, z + 3 + rnd() * 6, 1.3);
      }
    });
    for (let i = 0; i < 12; i++) rubble(CX - 8 + rnd() * 62, CZ - 6 + rnd() * 20, 1.1 + rnd() * 1.4);
    for (let i = 0; i < 7; i++) rubble(-72 + rnd() * 26, -112 + rnd() * 24, 1 + rnd() * 1.3);
    const nearMat = new THREE.MeshStandardMaterial({ map: stone.albedo, normalMap: stone.normal, normalScale: new THREE.Vector2(1.2, 1.2), color: new THREE.Color('#e6d3b4'), roughness: 1, metalness: 0 });
    nearMat.onBeforeCompile = haze('3.2', holo('8.0'));
    nearMat.customProgramCacheKey = () => 'kemet-near';
    const nearMesh = new THREE.Mesh(merge(near), nearMat);
    nearMesh.castShadow = true; nearMesh.receiveShadow = true;
    this.scene.add(nearMesh);

    // the obelisk carries inscriptions: the relief map as a bump on a second uv set
    const OX = -60, OZ = -102, oy = groundH(OX, OZ) - 0.4;
    const ob = merge([
      [slab(5.6, 5.6, 5.2, 5.2, 1.7), at(OX, oy, OZ, 0.2)],
      [slab(3.5, 3.5, 2.35, 2.35, 28), at(OX, oy + 1.7, OZ, 0.2)],
      [slab(2.35, 2.35, 0.06, 0.06, 2.9), at(OX, oy + 29.7, OZ, 0.2)],
    ]);
    const glyphs = relief.clone(); glyphs.channel = 1; glyphs.needsUpdate = true;
    const obMat = nearMat.clone();
    obMat.normalMap = null; obMat.bumpMap = glyphs; obMat.bumpScale = 5;
    obMat.onBeforeCompile = haze('3.2', holo('8.0'));
    obMat.customProgramCacheKey = () => 'kemet-obelisk';
    const obMesh = new THREE.Mesh(ob, obMat);
    obMesh.castShadow = true; obMesh.receiveShadow = true;
    this.scene.add(obMesh);
  }

  private buildBlocks(stone: { albedo: THREE.Texture; normal: THREE.Texture; orm: THREE.Texture }) {
    const L = this.layout, U = this.uniforms;
    const mat = new THREE.MeshStandardMaterial({
      map: stone.albedo, normalMap: stone.normal, normalScale: new THREE.Vector2(1.3, 1.3),
      roughnessMap: stone.orm, aoMap: stone.orm, aoMapIntensity: 1, roughness: 1, metalness: 0,
    });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U, this.holoU);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\n${BLOCK_PARS}\nuniform float uTexScale; uniform float uRelScale;\nvarying vec2 vFaceUv; varying vec2 vFaceDim; varying vec3 vRel; varying vec3 vRelT; varying vec3 vRelB; varying vec2 vTintOcc; varying float vStain;`)
        .replace('#include <beginnormal_vertex>', `vec3 kPos; vec4 kQuat; vec3 kSize;\nkemetBlock(kPos, kQuat, kSize);\nvec3 objectNormal = qrot(kQuat, normalize(normal / kSize));`)
        .replace('#include <begin_vertex>', /* glsl */ `
          vec3 transformed = kPos + qrot(kQuat, position * kSize);
          float fi = floor(uv.x*0.5 + 0.0001);
          vec2 fuv = vec2(uv.x - 2.0*fi, uv.y);
          vec2 dims = fi < 1.5 ? vec2(kSize.z, kSize.y) : (fi < 3.5 ? vec2(kSize.x, kSize.z) : vec2(kSize.x, kSize.y));
          vFaceUv = fuv; vFaceDim = dims;
          vec2 tuv = (fuv*dims + vec2(aMisc.x*37.0 + fi*1.7, aMisc.y*91.0 + fi*3.3))/uTexScale;
          vMapUv = tuv; vNormalMapUv = tuv; vRoughnessMapUv = tuv; vAoMapUv = tuv;
          float relFlag = floor(aMisc.z + 0.01);
          float occ = fract(aMisc.z + 0.0001)/0.49;
          vTintOcc = vec2(aMisc.y, 1.0 - 0.62*occ*kE2);
          float ks = fract(aMisc.x*17.3 + fi*0.371);
          vStain = ks*ks*(fi > 1.5 && fi < 3.5 ? 0.6 : 1.0);
          vRel = vec3((aRel + vec2((0.5 - fuv.x)*kSize.x, (fuv.y - 0.5)*kSize.y))/uRelScale, step(4.5, fi)*relFlag);
          vRelT = normalize(normalMatrix*qrot(kQuat, vec3(1.0, 0.0, 0.0)));
          vRelB = normalize(normalMatrix*qrot(kQuat, vec3(0.0, 1.0, 0.0)));
        `);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\n${HOLO_PARS}\nuniform sampler2D uRelief; uniform float uRelStrength;\nvarying vec2 vFaceUv; varying vec2 vFaceDim; varying vec3 vRel; varying vec3 vRelT; varying vec3 vRelB; varying vec2 vTintOcc; varying float vStain;`)
        .replace('#include <map_fragment>', /* glsl */ `
          #include <map_fragment>
          float kt = vTintOcc.x;
          diffuseColor.rgb *= mix(vec3(0.84, 0.82, 0.79), vec3(1.07, 1.05, 1.01), kt);
          // dark weathering / lichen patches, different on every stone and face
          float kg = texture2D(roughnessMap, vMapUv*0.29 + vec2(kt*13.0, vStain*7.0)).b*0.75 + texture2D(roughnessMap, vMapUv*1.7 + vec2(vStain*3.0, kt*5.0)).b*0.25;
          float kcov = mix(0.69, 0.5, vStain);
          float kpatch = smoothstep(kcov, kcov + 0.075, kg);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb*vec3(0.34, 0.325, 0.32), kpatch*0.72);
          vec2 ked = min(vFaceUv, 1.0 - vFaceUv)*vFaceDim;
          float kseam = smoothstep(0.0, 0.2, min(ked.x, ked.y));
          diffuseColor.rgb *= mix(0.84, 1.0, kseam);
          float kre = 1.0/1600.0;
          float kh0 = texture2D(uRelief, vRel.xy).r;
          vec2 kRelG = vec2(texture2D(uRelief, vRel.xy + vec2(kre, 0.0)).r - kh0, texture2D(uRelief, vRel.xy + vec2(0.0, kre)).r - kh0)*vRel.z;
          diffuseColor.rgb *= mix(1.0, mix(0.8, 1.0, kh0), vRel.z);
        `)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\nnormal = normalize(normal - uRelStrength*(kRelG.x*vRelT + kRelG.y*vRelB));`)
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= vTintOcc.y*mix(0.87, 1.0, kseam);`)
        .replace('#include <dithering_fragment>', HOLO_STD.replace('GRID', '4.0'));
    };
    mat.customProgramCacheKey = () => 'kemet-block';

    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    depth.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { uP: U.uP, uT: U.uT, uCalm: U.uCalm, uRayO: U.uRayO, uRayD: U.uRayD, uPush: U.uPush });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\n${BLOCK_PARS}`)
        .replace('#include <begin_vertex>', `vec3 kPos; vec4 kQuat; vec3 kSize;\nkemetBlock(kPos, kQuat, kSize);\nvec3 transformed = kPos + qrot(kQuat, position * kSize);`);
    };
    depth.customProgramCacheKey = () => 'kemet-depth';

    const VARIANTS = 4;
    const idx: number[][] = Array.from({ length: VARIANTS }, () => []);
    for (let i = 0; i < L.count; i++) idx[Math.floor(L.misc[i * 4] * 997) % VARIANTS].push(i);
    const pick = (src: Float32Array, n: number, list: number[]) => {
      const out = new Float32Array(list.length * n);
      for (let j = 0; j < list.length; j++) for (let k = 0; k < n; k++) out[j * n + k] = src[list[j] * n + k];
      return out;
    };
    const I = new THREE.Matrix4();
    const sphere = new THREE.Sphere(new THREE.Vector3(0, 20, -20), 260);
    for (let v = 0; v < VARIANTS; v++) {
      const list = idx[v];
      if (!list.length) continue;
      const g = makeBlockGeometry(v + 1, this.q.segs);
      const set = (name: string, src: Float32Array, n: number) => g.setAttribute(name, new THREE.InstancedBufferAttribute(pick(src, n, list), n));
      set('aPosA', L.posA, 3); set('aPosF', L.posF, 3); set('aPosC', L.posC, 3);
      set('aQuatA', L.quatA, 4); set('aQuatC', L.quatC, 4);
      set('aSize', L.size, 4); set('aTime', L.time, 4); set('aMisc', L.misc, 4); set('aRel', L.rel, 2);
      g.boundingSphere = sphere.clone();
      g.boundingBox = new THREE.Box3(new THREE.Vector3(-260, -5, -280), new THREE.Vector3(260, 120, 240));
      const mesh = new THREE.InstancedMesh(g, mat, list.length);
      for (let j = 0; j < list.length; j++) mesh.setMatrixAt(j, I);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.boundingSphere = sphere.clone();
      mesh.boundingBox = g.boundingBox.clone();
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.customDepthMaterial = depth;
      this.scene.add(mesh);
    }
  }

  private buildDust() {
    const L = this.layout, rnd = mulberry32(404);
    const P: number[] = [], D: number[] = [], E: number[] = [];
    const BOX = [90, 40, 90];
    for (let i = 0; i < this.q.dust; i++) {
      P.push((rnd() - 0.5) * BOX[0], rnd() * BOX[1] * 0.5, (rnd() - 0.5) * BOX[2]);
      D.push(0, 0, 0); E.push(0, -1, rnd(), 0.03 + rnd() * rnd() * 0.09);
    }
    const stepA = this.q.name === 'low' ? 5 : 3, stepC = this.q.name === 'low' ? 4 : 2;
    for (let i = 0; i < L.count; i += stepA) {
      const n = qrotJS(L.quatA, i * 4, [0, 0, 1]);
      for (let k = 0; k < 2; k++) {
        P.push(L.posA[i * 3] + n[0] * L.size[i * 4 + 2] * 0.5 + (rnd() - 0.5) * L.size[i * 4], L.posA[i * 3 + 1] - L.size[i * 4 + 1] * 0.4, L.posA[i * 3 + 2] + n[2] * L.size[i * 4 + 2] * 0.5);
        D.push(n[0] * (0.8 + rnd() * 1.6) + (rnd() - 0.5), -1.2 - rnd() * 2.2, n[2] * (0.8 + rnd() * 1.6) + (rnd() - 0.5));
        E.push(L.time[i * 4] + rnd() * 0.02, 0.05 + rnd() * 0.03, rnd(), 0.5 + rnd() * 0.9);
      }
    }
    for (let i = 0; i < L.count; i += stepC) {
      const n = qrotJS(L.quatC, i * 4, [0, 0, -1]);
      const t0 = L.time[i * 4 + 2] + L.time[i * 4 + 3] * 0.86;
      P.push(L.posC[i * 3] + n[0] * 0.9, L.posC[i * 3 + 1] - L.size[i * 4 + 1] * 0.5, L.posC[i * 3 + 2] + n[2] * 0.9);
      D.push(n[0] * (0.6 + rnd()) + (rnd() - 0.5) * 0.8, 0.2 + rnd() * 0.7, n[2] * (0.6 + rnd()) + (rnd() - 0.5) * 0.8);
      E.push(t0, 0.028 + rnd() * 0.022, rnd(), 0.7 + rnd() * 1.2);
    }
    // ── the temple lands: a heavy wall of sand rolls out from the foot of the pylons ──
    const big = this.q.name === 'high' ? 1 : this.q.name === 'medium' ? 0.6 : 0.3;
    const T0 = 0.705;
    for (let i = 0; i < 300 * big; i++) {            // ground-hugging billow, front
      const x = (rnd() - 0.5) * 62, side = Math.abs(x) > 27;
      P.push(x, 0.4 + rnd() * 2.2, TEMPLE_Z + (side ? -rnd() * 8 : 0.5 + rnd() * 2.5));
      D.push((rnd() - 0.5) * 10 + Math.sign(x) * (side ? 9 + rnd() * 8 : 2), 1.5 + rnd() * 7.5, side ? rnd() * 6 : 7 + rnd() * 17);
      E.push(T0 + rnd() * 0.035, 0.085 + rnd() * 0.06, rnd(), 5.5 + rnd() * 8.5);
    }
    for (let i = 0; i < 90 * big; i++) {             // rising plume behind / above the towers
      const x = (rnd() - 0.5) * 50;
      P.push(x, 2 + rnd() * 18, TEMPLE_Z - 2 - rnd() * 8);
      D.push((rnd() - 0.5) * 6, 5 + rnd() * 12, 2 + rnd() * 6);
      E.push(T0 + 0.005 + rnd() * 0.04, 0.09 + rnd() * 0.06, rnd(), 5 + rnd() * 7);
    }
    for (let i = 0; i < 40 * big; i++) {             // blast through the gateway
      P.push((rnd() - 0.5) * 5, 0.5 + rnd() * 8, TEMPLE_Z - 3);
      D.push((rnd() - 0.5) * 5, 1 + rnd() * 4, 16 + rnd() * 22);
      E.push(T0 + 0.012 + rnd() * 0.02, 0.07 + rnd() * 0.05, rnd(), 3 + rnd() * 4);
    }
    for (let i = 0; i < 520 * big; i++) {            // sand shaken loose from the cornices and lintel, streaming down
      const x = (rnd() - 0.5) * 51, y = Math.abs(x) < 3.6 ? 13 + rnd() * 4 : 12 + rnd() * 13.5;
      P.push(x, y, TEMPLE_Z + 0.2 - 0.075 * y + rnd() * 0.5);
      D.push((rnd() - 0.5) * 1.6, -(4 + rnd() * (y - 2)), 0.6 + rnd() * 1.6);
      E.push(T0 + 0.004 + rnd() * 0.05, 0.035 + rnd() * 0.04, rnd(), 0.25 + rnd() * 0.75);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('aDir', new THREE.Float32BufferAttribute(D, 3));
    g.setAttribute('aEv', new THREE.Float32BufferAttribute(E, 4));
    const mat = new THREE.ShaderMaterial({
      vertexShader: DUST_VERT, fragmentShader: DUST_FRAG, transparent: true, depthWrite: false, fog: false,
      uniforms: {
        uP: this.uniforms.uP, uT: this.uniforms.uT, uScale: { value: 800 }, uCam: { value: new THREE.Vector3() },
        uBox: { value: new THREE.Vector3(BOX[0], BOX[1], BOX[2]) }, uColor: { value: new THREE.Color('#dcc4a0') }, uOpacity: { value: 0.36 },
      },
    });
    this.dust = new THREE.Points(g, mat);
    this.dust.frustumCulled = false;
    this.dust.renderOrder = 5;
    this.scene.add(this.dust);
  }

  private buildShafts() {
    const beam = SUN.clone().multiplyScalar(-1);
    const LEN = 27;
    const s0 = this.layout.shafts[0];
    const half = new THREE.Vector3(LEN / 2, s0 ? s0.h / 2 : 1.5, s0 ? s0.w / 2 : 1.3);
    this.shaftMat = new THREE.ShaderMaterial({
      vertexShader: SHAFT_VERT, fragmentShader: SHAFT_FRAG, transparent: true, depthWrite: false, fog: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uOpacity: { value: 0 }, uColor: { value: new THREE.Color('#ffd3a0') }, uHalf: { value: half } },
    });
    const g = new THREE.BoxGeometry(LEN, half.y * 2, half.z * 2);
    const qd = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), beam);
    this.scene.add(this.shafts);
    for (const s of this.layout.shafts) {
      const m = new THREE.Mesh(g, this.shaftMat);
      m.quaternion.copy(qd);
      m.position.set(s.x, s.y, s.z).addScaledVector(beam, LEN / 2 - 1.5);
      m.renderOrder = 4;
      this.shafts.add(m);
    }
  }

  /** Hologram reveal, t: 0 (flat preloader blue) → 1 (the real scene). */
  setHolo(t: number) {
    this.holoT = t;
    const e = (x: number) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
    this.holoU.uHoloF.value.set(1.75 * e(t / 0.6), 1.75 * e((t - 0.36) / 0.64));
    this.holoU.uHoloOn.value = t < 1 ? 1 : 0;
  }
  private initHolo() {
    // Colours are given as they should appear on screen. With the post chain, materials write linear HDR that
    // is tone-mapped afterwards, so there the targets are pushed back through the ACES curve.
    const fwd = (c: number[]) => {
      const v = c.map((x) => x / 0.6);
      const a = [0.59719 * v[0] + 0.35458 * v[1] + 0.04823 * v[2], 0.076 * v[0] + 0.90834 * v[1] + 0.01566 * v[2], 0.0284 * v[0] + 0.13383 * v[1] + 0.83777 * v[2]]
        .map((x) => (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.432951) + 0.238081));
      return [1.60475 * a[0] - 0.53108 * a[1] - 0.07367 * a[2], -0.10208 * a[0] + 1.10813 * a[1] - 0.00605 * a[2], -0.00327 * a[0] - 0.07276 * a[1] + 1.07602 * a[2]];
    };
    const set = (u: { value: THREE.Color }, hex: string) => {
      const c = new THREE.Color(hex);           // linear working-space values of the on-screen colour
      if (!this.composer) { u.value.setRGB(...(new THREE.Color().setHex(c.getHex(THREE.SRGBColorSpace), THREE.LinearSRGBColorSpace).toArray() as [number, number, number]), THREE.LinearSRGBColorSpace); return; }
      const target = [c.r, c.g, c.b];
      let x = target.slice();
      for (let i = 0; i < 80; i++) { const f = fwd(x); x = x.map((v, k) => Math.max(1e-4, v * Math.pow(Math.max(1e-4, target[k]) / Math.max(1e-4, f[k]), 0.8))); }
      u.value.setRGB(x[0], x[1], x[2], THREE.LinearSRGBColorSpace);
    };
    set(this.holoU.uHoloBg, '#6395c2'); set(this.holoU.uHoloLine, '#d6e9fb'); set(this.holoU.uHoloEdge, '#ffdda8');
    this.holoU.uHoloGain.value = this.composer ? 1.5 : 1.15;
  }
  setProgress(p: number) { this.progress = p; }
  stats() { const i = this.renderer.info; return `load ${(this.loadMs / 1000).toFixed(1)}s · ${this.ema.toFixed(1)} ms · dpr ${this.dpr.toFixed(2)} · ${i.render.calls} calls · ${(i.render.triangles / 1000).toFixed(0)}k tris`; }
  setPointer(x: number, y: number) { this.pointer.set(x, y); this.pushTarget = 1; }
  releasePointer() { this.pushTarget = 0; }

  resize = () => {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight;
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);
    if (this.composer) { this.composer.setPixelRatio(this.dpr); this.composer.setSize(w, h); }
    this.camera.aspect = w / h;
    (this.dust.material as THREE.ShaderMaterial).uniforms.uScale.value = h * this.dpr * 0.5;
  };

  private update(dt: number) {
    const cap = this.capture;
    const Praw = cap ? cap.p : this.progress;         // 0 … P_END (see camera.ts)
    const P = unhold(Praw);                           // the same, without the rest inside the hall
    const looped = P > CUT_UNHELD;                    // past the cut hidden in the haze: the stones are a pyramid again
    const p = looped ? 0 : Math.min(P, 1);            // story progress that drives the stones
    const U = this.uniforms, M = THREE.MathUtils;
    U.uP.value = p;
    U.uT.value = cap ? 20 : this.clock.elapsedTime;
    if (cap) { this.pointerS.set(0, 0); this.pointer.set(0, 0); }
    sampleCamera(Praw, this.cam);
    const k = 1 - Math.exp(-dt * 2.2);
    this.pointerS.x += (this.pointer.x - this.pointerS.x) * k;
    this.pointerS.y += (this.pointer.y - this.pointerS.y) * k;
    const amp = this.reduced ? 0 : M.lerp(1.5, 0.22, M.smoothstep(p, 0.02, 0.4));
    const cam = this.camera;
    // a short, heavy tremor as the last stones seat themselves
    const quake = this.reduced || cap ? 0 : Math.exp(-Math.pow((P - 0.732) / 0.016, 2)) * 0.1;
    cam.position.set(
      this.cam.pos[0] + this.pointerS.x * amp + Math.sin(P * 3100) * quake * 0.5,
      Math.max(0.9, this.cam.pos[1] - this.pointerS.y * amp * 0.4 + Math.sin(P * 2300) * quake),
      this.cam.pos[2],
    );
    this.tgt.set(this.cam.tgt[0], this.cam.tgt[1], this.cam.tgt[2]);
    cam.lookAt(this.tgt);
    // keep the horizontal framing on narrow viewports
    const widen = Math.pow(M.clamp(1.62 / cam.aspect, 1, 2.8), 0.92);
    cam.fov = M.radToDeg(2 * Math.atan(Math.tan(M.degToRad(this.cam.fov) / 2) * widen));
    if (cap) { cam.aspect = 1.6; cam.setViewOffset(1440, 900, (cap.tile % 2) * 720 - 10, Math.floor(cap.tile / 2) * 300 - 10, 740, 320); }
    cam.updateProjectionMatrix();
    this.sky.position.copy(cam.position);
    // pointer ray for the repulsion
    // a lightly under-damped spring: the field trails the cursor and overshoots a touch, so the stones sway
    for (let n = Math.max(1, Math.ceil(dt / 0.012)), h = Math.min(dt, 0.1) / n, i = 0; i < n; i++) {
      this.pointerV.x += ((this.pointer.x - this.pointerF.x) * 46 - this.pointerV.x * 8.5) * h;
      this.pointerV.y += ((this.pointer.y - this.pointerF.y) * 46 - this.pointerV.y * 8.5) * h;
      this.pointerF.x += this.pointerV.x * h; this.pointerF.y += this.pointerV.y * h;
    }
    cam.updateMatrixWorld();
    this.ray.set(this.pointerF.x, -this.pointerF.y, 0.5).unproject(cam).sub(cam.position).normalize();
    this.holoU.uCamM.value.copy(cam.matrixWorld);
    U.uRayO.value.copy(cam.position);
    U.uRayD.value.copy(this.ray);
    const sweep = Math.min(0.3, this.pointerV.length() * 0.22);   // a quick pass shoves a little harder
    U.uPush.value += ((this.reduced || cap ? 0 : this.pushTarget * (1 + sweep)) - U.uPush.value) * (1 - Math.exp(-dt * 3.5));
    // shadow frustum follows the action from the pyramid to the temple
    const sz = M.lerp(0, TEMPLE_Z - 18, M.smoothstep(p, 0.34, 0.66));
    this.sun.target.position.set(0, 0, sz);
    this.sun.position.copy(this.sun.target.position).addScaledVector(SUN, 280);

    // atmosphere: the settle kicks up haze; the exit walks into a sandstorm; the pyramid returns out of it
    let dens = FOG_D0;
    for (let i = 0; i < FOG_KEYS.length - 1; i++) {
      const a = FOG_KEYS[i], b = FOG_KEYS[i + 1];
      if (P >= a[0] && P <= b[0]) { const t = M.smoothstep(P, a[0], b[0]); dens = Math.exp(M.lerp(Math.log(a[1]), Math.log(b[1]), t)); }
    }
    dens *= 1 + 0.9 * Math.exp(-Math.pow((P - 0.748) / 0.03, 2));
    (this.scene.fog as THREE.FogExp2).density = dens;
    const haze = Math.log(dens / FOG_D0);
    (this.sky.material as THREE.ShaderMaterial).uniforms.uHazeMix.value = M.clamp(haze / Math.log(0.03 / FOG_D0), 0, 1);

    const du = (this.dust.material as THREE.ShaderMaterial).uniforms;
    du.uCam.value.copy(cam.position);
    du.uScale.value = ((cap ? this.renderer.domElement.height * 2.8125 : this.renderer.domElement.height) * 0.5) / Math.tan(M.degToRad(cam.fov) / 2);
    du.uOpacity.value = (0.36 + 0.4 * M.clamp(haze / Math.log(0.0056 / FOG_D0), 0, 1)) * M.smoothstep(this.holoT, 0.75, 1);
    const inside = !looped && P > 0.84;
    this.shaftMat.uniforms.uOpacity.value = 0.2 * M.smoothstep(p, 0.84, 0.96) * (1 - M.smoothstep(P, 1.1, 1.15));
    this.shafts.visible = inside;
    this.hall.intensity = looped ? 0 : 95 * M.smoothstep(p, 0.6, 0.76);
    this.renderer.toneMappingExposure = this.exposure.value * M.lerp(1, 1.12, M.smoothstep(P, 0.88, 1) * (1 - M.smoothstep(P, 1.06, 1.14)));
  }

  private render() {
    if (this.composer) this.composer.render(); else this.renderer.render(this.scene, this.camera);
  }

  private adapt(dt: number, now: number) {
    this.ema += (dt * 1000 - this.ema) * 0.06;
    if (++this.frames < 50) return;
    this.frames = 0;
    if (this.ema > 21.5 && this.dpr > 0.75) {
      if (this.raisedAt > 0 && now - this.raisedAt < 6) this.dprCeil = Math.max(0.75, this.dpr - 0.15); // the last raise was too much
      this.dpr = Math.max(0.75, this.dpr - 0.15); this.resize(); this.ema = 16.7;
    } else if (this.ema < 17.4 && this.dpr < this.dprCeil - 0.01 && now - this.lastRaise > 5) {
      this.dpr = Math.min(this.dprCeil, this.dpr + 0.15); this.lastRaise = now; this.raisedAt = now; this.resize();
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.clock.start();
    window.addEventListener('resize', () => { this.resize(); if (this.running) { this.camera.updateProjectionMatrix(); this.render(); } });
    this.renderer.setAnimationLoop(() => {
      const dt = Math.min(0.1, this.clock.getDelta());
      this.adapt(dt, this.clock.elapsedTime);   // before the draw: resizing the buffer clears it, so the same frame must repaint it
      this.update(dt);
      this.render();
    });
  }

  dispose() {
    this.running = false;
    this.renderer.setAnimationLoop(null);
    this.renderer.dispose();
  }
}
