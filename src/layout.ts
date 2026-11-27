// Procedural block layouts: pyramid (A), suspended cloud (F), temple (C).
// Pure math — no three.js — so it can be verified offline and reused anywhere.
import { TEMPLE_Z, sampleCamera } from './camera';

export const PYR_L = 64;
export const PYR_H = 40.7;
export const PYR_YAW = (-28 * Math.PI) / 180;

type Q = [number, number, number, number];

export function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const qY = (a: number): Q => [0, Math.sin(a / 2), 0, Math.cos(a / 2)];
const qX = (a: number): Q => [Math.sin(a / 2), 0, 0, Math.cos(a / 2)];
function qMul(a: Q, b: Q): Q {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export interface Shaft { x: number; y: number; z: number; w: number; h: number }

export interface Layout {
  count: number;
  module: { h: number; d: number };
  posA: Float32Array; quatA: Float32Array;
  posF: Float32Array;
  posC: Float32Array; quatC: Float32Array;
  size: Float32Array;  // wA, h, d, wC
  time: Float32Array;  // release start, release duration, arrive start, arrive duration
  misc: Float32Array;  // seed, tint, relief flag (integer part) + occlusion (fraction / 0.49), lift
  rel: Float32Array;   // relief origin (u, v) in wall space
  shafts: Shaft[];     // window openings in the hall (world space)
  coreComplete: boolean;
}

interface PBlock { x: number; y: number; z: number; th: number; w: number; cls: number; yN: number }
interface TSlot {
  x: number; y: number; z: number; q: Q; w: number; cls: number;
  order: number; relief: number; ru: number; rv: number; occ: number;
}

function fillRun(len: number, W: number[], avail: number[] | null, rnd: () => number) {
  const total = avail ? avail[0] + avail[1] + avail[2] : Infinity;
  if (total <= 0) return null;
  const wavg = (W[0] + W[1] + W[2]) / 3;
  let n = Math.max(1, Math.round(len / wavg));
  let short = false;
  if (n > total) { n = total; short = true; }
  const left = avail ? avail.slice() : [1e9, 1e9, 1e9];
  const cls: number[] = [];
  let sum = 0;
  for (let i = 0; i < n; i++) {
    let c = Math.floor(rnd() * 3) % 3;
    while (left[c] <= 0) c = (c + 1) % 3;
    left[c]--; cls.push(c); sum += W[c];
  }
  if (!short) {
    for (let it = 0; it < 8; it++) {
      const err = len - sum;
      if (Math.abs(err) < W[0] * 0.05) break;
      let best = -1, bc = 0, be = Math.abs(err);
      for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) {
        if (c === cls[i] || left[c] <= 0) continue;
        const e = Math.abs(err - (W[c] - W[cls[i]]));
        if (e < be - 1e-6) { be = e; best = i; bc = c; }
      }
      if (best < 0) break;
      left[cls[best]]++; left[bc]--; sum += W[bc] - W[cls[best]]; cls[best] = bc;
    }
  }
  if (avail) { avail[0] = left[0]; avail[1] = left[1]; avail[2] = left[2]; }
  return { cls, scale: short ? 1 : len / sum };
}

export function buildLayout(courses: number, seed = 7): Layout {
  const rnd = mulberry32(seed);
  const N = courses;
  const h = PYR_H / N;
  const d = h * 1.65;
  const W = [h * 1.36, h * 1.72, h * 2.12];
  const OV = h * 0.06; // overlap: eroded arrises of neighbouring stones bite into each other, closing the joints

  // ───────────────────────── Pyramid ─────────────────────────
  const pyr: PBlock[] = [];
  for (let k = 0; k < N; k++) {
    const S = PYR_L * (1 - k / N);
    const y = (k + 0.5) * h;
    const emit = (u0: number, len: number, zc: number, side: number) => {
      const run = fillRun(len, W, null, rnd)!;
      const th = (side * Math.PI) / 2 + PYR_YAW;
      const c = Math.cos(th), s = Math.sin(th);
      let u = u0;
      for (const cl of run.cls) {
        const w = W[cl] * run.scale;
        const uc = u + w / 2; u += w;
        const zz = zc + (rnd() - 0.5) * h * 0.035;
        pyr.push({
          x: uc * c + zz * s, y, z: -uc * s + zz * c,
          th: th + (rnd() - 0.5) * 0.014, w, cls: cl, yN: (k + 0.5) / N,
        });
      }
    };
    if (S < 2 * d * 1.25) {
      const rows = Math.max(1, Math.round(S / d));
      const sp = Math.min(d, S / rows);
      for (let r = 0; r < rows; r++) emit(-S / 2, S, (r + 0.5 - rows / 2) * sp, 0);
    } else {
      for (let side = 0; side < 4; side++) emit(-S / 2, S - d, S / 2 - d / 2, side);
    }
  }
  const P = pyr.length;
  const avail = [0, 0, 0];
  for (const b of pyr) avail[b.cls]++;

  // ───────────────────────── Temple ─────────────────────────
  const slots: TSlot[] = [];
  const shafts: Shaft[] = [];
  let exhausted = false;
  let relCursor = 0;
  let occDefault = 0; // ambient occlusion of the slot once the temple stands (0 open air … 1 deep interior)
  interface WOpt { tilt?: number; relief?: boolean; order: number; push?: number; occ?: number }
  const wall = (x0: number, z0: number, x1: number, z1: number, y: number, nx: number, nz: number, o: WOpt) => {
    if (exhausted) return;
    let dx = x1 - x0, dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) return;
    dx /= len; dz /= len;
    if (dz * nx - dx * nz < 0) { x0 = x1; z0 = z1; dx = -dx; dz = -dz; }
    const th = Math.atan2(-dz, dx);
    const run = fillRun(len, W, avail, rnd);
    if (!run) { exhausted = true; return; }
    const q = qMul(qY(th), qX(o.tilt || 0));
    const push = o.push || 0;
    let s = 0;
    const ru0 = relCursor; relCursor += len + 3.7;
    for (const cl of run.cls) {
      const w = W[cl] * run.scale;
      const sc = s + w / 2; s += w;
      slots.push({
        x: x0 + dx * sc - nx * (d / 2 - push), y, z: z0 + dz * sc - nz * (d / 2 - push) + TEMPLE_Z,
        q, w, cls: cl, order: Math.min(1, Math.max(0, o.order + (rnd() - 0.5) * 0.02)),
        relief: o.relief ? 1 : 0, ru: ru0 + sc, rv: y, occ: o.occ ?? occDefault,
      });
    }
    if (avail[0] + avail[1] + avail[2] <= 0) exhausted = true;
  };

  const G = 3.6;            // gateway half width
  const TW = 22, DP = 8;    // tower width / depth
  const XO = G + TW;
  const BAT = 0.075;        // batter
  const np = Math.round(25 / h);
  const A = 12, Z0 = -DP, Z1 = -40;
  const nw = Math.round(14 / h);
  const PXc = 5.6, LP = 2 * d;
  const npier = Math.round(12.4 / h);
  const pierZ = [-12.5, -20, -27.5, -35];
  const floorY = 0.14 - h / 2;

  // Pylon towers
  for (let j = 0; j < np; j++) {
    const y = (j + 0.5) * h;
    const top = j === np - 1, roll = j === np - 2;
    const zf = -BAT * y, xo = XO - BAT * y;
    const push = top ? 0.36 * h : roll ? -0.1 * h : 0;
    const tilt = top ? -0.34 : Math.atan(BAT);
    const order = top ? 0.985 : roll ? 0.95 : 0.1 + 0.74 * (j / np);
    for (const sx of [-1, 1]) {
      wall(sx * G, zf, sx * xo, zf, y, 0, 1, { tilt, relief: !top && !roll, order, push });
      wall(sx * xo, zf - d, sx * xo, -DP, y, sx, 0, { tilt, relief: !top && !roll, order, push });
      wall(sx * G, zf - d, sx * G, -DP, y, -sx, 0, { relief: true, order, occ: 0.45 });
    }
  }
  // Gate lintel
  occDefault = 0.3;
  {
    const j0 = Math.round(13 / h);
    const zf = -1.0, zb = -DP + 1.0;
    for (let jj = 0; jj < 4; jj++) {
      const y = (j0 + jj + 0.5) * h;
      if (jj === 0) {
        const rows = Math.max(2, Math.round((zf - zb) / d));
        for (let r = 0; r < rows; r++) wall(-G, zf - (r * (zf - zb - d)) / (rows - 1), G, zf - (r * (zf - zb - d)) / (rows - 1), y, 0, 1, { order: 0.9, relief: r === 0 });
      } else {
        const top = jj === 3;
        wall(-G, zf, G, zf, y, 0, 1, { order: top ? 0.97 : 0.93, relief: !top, push: top ? 0.36 * h : 0, tilt: top ? -0.34 : 0 });
        wall(-G, zb, G, zb, y, 0, -1, { order: 0.93 });
      }
    }
  }
  // Hall walls
  occDefault = 0.85;
  const winZ = [-16.2, -23.7, -31.2];
  const winHalf = 1.3;
  for (let j = 0; j < nw; j++) {
    const y = (j + 0.5) * h;
    const order = 0.08 + 0.6 * (j / nw);
    // right wall
    wall(A, Z0, A, Z1, y, -1, 0, { relief: true, order });
    // left wall, with clerestory openings near the top
    if (j >= nw - 4 && j < nw - 1) {
      let zs = Z0;
      for (const wz of winZ) { wall(-A, zs, -A, wz + winHalf, y, 1, 0, { relief: true, order }); zs = wz - winHalf; }
      wall(-A, zs, -A, Z1, y, 1, 0, { relief: true, order });
    } else wall(-A, Z0, -A, Z1, y, 1, 0, { relief: true, order });
    // rear wall with the bright doorway
    if (y < 9.2) {
      wall(-A, Z1, -2.6, Z1, y, 0, 1, { relief: true, order });
      wall(2.6, Z1, A, Z1, y, 0, 1, { relief: true, order });
    } else wall(-A, Z1, A, Z1, y, 0, 1, { relief: true, order });
    // front wall of the hall, either side of the passage
    for (const sx of [-1, 1]) wall(sx * (G + d), Z0, sx * A, Z0, y, 0, -1, { order });
  }
  for (const wz of winZ) shafts.push({ x: -A, y: (nw - 2.5) * h, z: wz + TEMPLE_Z, w: winHalf * 2, h: 3 * h });
  // Piers
  for (let j = 0; j < npier; j++) {
    const y = (j + 0.5) * h;
    const cap = j === npier - 1;
    const order = cap ? 0.7 : 0.1 + 0.56 * (j / npier);
    const push = cap ? 0.22 * h : 0;
    for (const sx of [-1, 1]) for (const cz of pierZ) {
      const cx = sx * PXc, r = LP / 2;
      if (j % 2 === 0) {
        wall(cx - r, cz + r, cx + r, cz + r, y, 0, 1, { relief: true, order, push });
        wall(cx - r, cz - r, cx + r, cz - r, y, 0, -1, { relief: true, order, push });
      } else {
        wall(cx + r, cz - r, cx + r, cz + r, y, 1, 0, { relief: true, order, push });
        wall(cx - r, cz - r, cx - r, cz + r, y, -1, 0, { relief: true, order, push });
      }
    }
  }
  // Architraves
  occDefault = 0.7;
  {
    const y = (npier + 0.5) * h;
    for (const sx of [-1, 1]) {
      wall(sx * (PXc - LP / 2), Z0, sx * (PXc - LP / 2), Z1, y, -sx, 0, { relief: true, order: 0.74 });
      wall(sx * (PXc + LP / 2), Z0, sx * (PXc + LP / 2), Z1, y, sx, 0, { order: 0.74 });
    }
  }
  // Floors (hall + passage)
  {
    const rowsH = Math.ceil((Z0 - Z1) / d);
    for (let r = 0; r < rowsH; r++) wall(-A, Z0 - r * d, A, Z0 - r * d, floorY, 0, 1, { order: 0.03 + 0.04 * (r / rowsH) });
    const rowsP = Math.ceil(DP / d);
    for (let r = 0; r < rowsP; r++) wall(-G, -r * d, G, -r * d, floorY, 0, 1, { order: 0.02, occ: 0.45 });
  }
  // Aisle roofs (left one broken open)
  occDefault = 0.5;
  {
    const y = (npier + 1.5) * h;
    const rows = Math.floor((Z0 - Z1) / d);
    for (let r = 0; r < rows; r++) {
      const zr = Z0 - r * d;
      wall(PXc - LP / 2, zr, A + d, zr, y, 0, 1, { order: 0.8 });
      if (!(r % 5 === 2 || r % 5 === 3)) wall(-(PXc - LP / 2), zr, -(A + d), zr, y, 0, 1, { order: 0.8 });
    }
  }
  const coreComplete = !exhausted;
  occDefault = 0;
  // Filler: processional causeway, then forecourt terrace
  {
    const CW = 7.5;
    let r = 0;
    while (!exhausted && (r + 1) * d < 66) { wall(-CW, (r + 1) * d, CW, (r + 1) * d, floorY, 0, 1, { order: 0.0 + 0.05 * Math.min(1, r / 30) }); r++; }
    r = 0;
    while (!exhausted && (r + 1) * d < 22) {
      wall(CW, (r + 1) * d, XO + 2, (r + 1) * d, floorY, 0, 1, { order: 0.03 });
      wall(-CW, (r + 1) * d, -XO - 2, (r + 1) * d, floorY, 0, 1, { order: 0.03 });
      r++;
    }
    r = 0;
    while (!exhausted && r < 4000) { const z = 66 + (r + 1) * d; wall(-CW, z, CW, z, floorY, 0, 1, { order: 0.02 }); r++; }
  }

  // ───────────────────────── Pairing ─────────────────────────
  const pairA: number[] = new Array(P), pairC: number[] = new Array(P);
  let cursor = 0;
  for (let c = 0; c < 3; c++) {
    const ia: number[] = [], ic: number[] = [];
    for (let i = 0; i < P; i++) { if (pyr[i].cls === c) ia.push(i); if (slots[i] && slots[i].cls === c) ic.push(i); }
    ia.sort((a, b) => (Math.round(pyr[a].y / h) - Math.round(pyr[b].y / h)) || (pyr[a].x - pyr[b].x));
    ic.sort((a, b) => (Math.round(slots[a].y / h) - Math.round(slots[b].y / h)) || (slots[a].x - slots[b].x));
    const n = Math.min(ia.length, ic.length);
    for (let i = 0; i < n; i++) { pairA[cursor] = ia[i]; pairC[cursor] = ic[i]; cursor++; }
  }
  const count = cursor;

  // Camera corridor (kept clear of suspended stones)
  const corridor: number[][] = [];
  const cam = { pos: [0, 0, 0], tgt: [0, 0, 0], fov: 0 };
  for (let i = 0; i <= 44; i++) { sampleCamera(0.14 + (0.56 * i) / 44, cam); corridor.push([cam.pos[0], cam.pos[1], cam.pos[2], 6.5]); }
  // …and the sight line toward the temple site, so the composition keeps an open core
  sampleCamera(0.45, cam);
  for (let i = 1; i <= 26; i++) {
    const t = i / 26;
    corridor.push([cam.pos[0] + (0 - cam.pos[0]) * t, cam.pos[1] + (15 - cam.pos[1]) * t, cam.pos[2] + (TEMPLE_Z - 24 - cam.pos[2]) * t, 8 + 7 * t]);
  }

  const out: Layout = {
    count, module: { h, d },
    posA: new Float32Array(count * 3), quatA: new Float32Array(count * 4),
    posF: new Float32Array(count * 3),
    posC: new Float32Array(count * 3), quatC: new Float32Array(count * 4),
    size: new Float32Array(count * 4), time: new Float32Array(count * 4),
    misc: new Float32Array(count * 4), rel: new Float32Array(count * 2),
    shafts, coreComplete,
  };
  const O = [0, 14, 0];
  for (let i = 0; i < count; i++) {
    const a = pyr[pairA[i]], c = slots[pairC[i]];
    out.posA.set([a.x, a.y, a.z], i * 3);
    out.quatA.set(qY(a.th), i * 4);
    out.posC.set([c.x, c.y, c.z], i * 3);
    out.quatC.set(c.q, i * 4);
    out.size.set([a.w + OV, h * 1.06, d, c.w + OV], i * 4);
    // suspended position: ordered "exploded" lattice, pulled a little toward the destination
    const ez = (a.z - O[2]) * (a.z > 0 ? 3.0 : 2.2);
    const E = [O[0] + (a.x - O[0]) * 2.6, O[1] + (a.y - O[1]) * 1.05 + 4, O[2] + ez];
    const m = [(a.x + c.x) / 2, (a.y + c.y) / 2 + 6, (a.z + c.z) / 2];
    const k = 0.26;
    let fx = E[0] * (1 - k) + m[0] * k + (rnd() - 0.5) * 7;
    let fy = E[1] * (1 - k) + m[1] * k + (rnd() - 0.5) * 6;
    let fz = E[2] * (1 - k) + m[2] * k + (rnd() - 0.5) * 8;
    const FLOOR = 6.2; // clear of the sand even at the bottom of the levitation wave
    fy = Math.max(fy, FLOOR + rnd() * 3.5);
    // push out of the camera corridor
    let bd = 1e9, bi = 0;
    for (let j = 0; j < corridor.length; j++) {
      const p = corridor[j];
      const dd = ((p[0] - fx) ** 2 + (p[1] - fy) ** 2 + (p[2] - fz) ** 2) / (p[3] * p[3]);
      if (dd < bd) { bd = dd; bi = j; }
    }
    const R = corridor[bi][3] * (1 + rnd() * 0.35);
    if (bd < (R * R) / (corridor[bi][3] * corridor[bi][3])) {
      const p = corridor[bi];
      let vx = fx - p[0], vy = fy - p[1];
      let l = Math.hypot(vx, vy);
      if (l < 0.3) { vx = rnd() - 0.5; vy = rnd() * 0.6 + 0.1; l = Math.hypot(vx, vy); }
      fx = p[0] + (vx / l) * R; fy = Math.max(FLOOR, p[1] + (vy / l) * R);
      if (Math.hypot(fx - p[0], fy - p[1]) < R * 0.8) fx = p[0] + Math.sign(vx || 1) * R;
    }
    out.posF.set([fx, fy, fz], i * 3);
    const rs = 0.12 + 0.15 * (1 - a.yN) + rnd() * 0.012;
    const rd = 0.068 + rnd() * 0.012;
    const as = 0.485 + 0.17 * c.order + rnd() * 0.008;
    const ad = 0.064 + rnd() * 0.012;
    out.time.set([rs, rd, as, ad], i * 4);
    const g = (rnd() + rnd() + rnd()) / 3;
    out.misc.set([rnd(), g, c.relief + Math.min(1, c.occ) * 0.49, 2.5 + rnd() * 4], i * 4);
    out.rel.set([c.ru, c.rv], i * 2);
  }
  return out;
}
