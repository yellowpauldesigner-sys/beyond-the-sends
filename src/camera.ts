// Camera path — pure data + spline evaluation (no three.js dependency).
//
// Timeline (p):
//   0.00 – 1.00  the story: pyramid → suspension → temple → hypostyle hall
//   1.00 – 1.16  out through the rear doorway into thickening sand haze
//   1.16         the cut, hidden inside the haze: the stones are a pyramid again
//   1.16 – 1.40  the pyramid emerges from the dust; at 1.40 the frame equals p = 0 (the loop point)

export const TEMPLE_Z = -46; // world z of the temple facade
export const SUN_AZ = (70 * Math.PI) / 180; // from +z toward -x
export const SUN_EL = (15 * Math.PI) / 180;
/** The camera rests inside the hall for this long while the three promises turn past. */
export const HOLD = 0.18;
const CUT0 = 1.16;
export const P_CUT = CUT0 + HOLD;
export const P_END = 1.4 + HOLD;
/** Timeline position with the hold removed (story / atmosphere units). */
export const unhold = (p: number) => (p <= 1 ? p : p <= 1 + HOLD ? 1 : p - HOLD);
export const CUT_UNHELD = CUT0;
const HOLD_FOV = 44.6;

export interface CamKey {
  p: number;
  pos: [number, number, number];
  tgt: [number, number, number];
  fov: number;
}

export const CAM_KEYS: CamKey[] = [
  { p: 0.0, pos: [0, 2.4, 186], tgt: [0, 22.5, 0], fov: 30 },
  { p: 0.12, pos: [4.5, 5.5, 102], tgt: [0, 19.5, 0], fov: 31.5 },
  { p: 0.36, pos: [7, 11.5, 68], tgt: [0, 17.5, -12], fov: 33 },
  { p: 0.48, pos: [2.5, 10, 40], tgt: [0, 14.5, TEMPLE_Z], fov: 34 },
  { p: 0.62, pos: [0.4, 5.2, 24], tgt: [0, 13, TEMPLE_Z], fov: 35 },
  { p: 0.75, pos: [0, 1.9, 13], tgt: [0, 12.4, TEMPLE_Z], fov: 36 },
  { p: 0.86, pos: [0, 1.9, 7], tgt: [0, 12.0, TEMPLE_Z], fov: 36 },
  { p: 0.93, pos: [0, 2.3, TEMPLE_Z + 10], tgt: [0, 6.5, TEMPLE_Z - 30], fov: 40 },
  { p: 1.0, pos: [0, 2.7, TEMPLE_Z - 8.2], tgt: [0, 5.8, TEMPLE_Z - 40], fov: 46 },
];

// Through the hall, out of the bright doorway, into the dust.
const EXIT_KEYS: CamKey[] = [
  { p: 1.0, pos: [0, 2.7, TEMPLE_Z - 8.2], tgt: [0, 5.8, TEMPLE_Z - 40], fov: HOLD_FOV },
  { p: 1.045, pos: [0, 2.7, TEMPLE_Z - 11.5], tgt: [0, 5.6, TEMPLE_Z - 46], fov: HOLD_FOV },
  { p: 1.105, pos: [0, 2.6, TEMPLE_Z - 39], tgt: [0, 5.2, TEMPLE_Z - 90], fov: 44 },
  { p: CUT0, pos: [0, 2.4, TEMPLE_Z - 76], tgt: [0, 8, TEMPLE_Z - 360], fov: 40 },
];

const RETURN_FROM_Z = 345;

// Monotone cubic Hermite through non-uniform keys.
function hermite(vals: number[], ts: number[], t: number): number {
  const n = ts.length;
  if (t <= ts[0]) return vals[0];
  if (t >= ts[n - 1]) return vals[n - 1];
  let i = 0;
  while (i < n - 2 && t > ts[i + 1]) i++;
  const h = ts[i + 1] - ts[i];
  const u = (t - ts[i]) / h;
  const d = (k: number) => (vals[k + 1] - vals[k]) / (ts[k + 1] - ts[k]);
  const tan = (k: number) => {
    if (k === 0 || k === n - 1) return 0; // ease in / out at the ends
    const a = d(k - 1), b = d(k);
    if (a * b <= 0) return 0;
    const w1 = ts[k + 1] - ts[k], w0 = ts[k] - ts[k - 1];
    return (3 * (w0 + w1)) / ((2 * w1 + w0) / a + (w1 + 2 * w0) / b); // harmonic mean (no overshoot)
  };
  const m0 = tan(i) * h, m1 = tan(i + 1) * h;
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * vals[i] + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * vals[i + 1] + (u3 - u2) * m1;
}

type Out = { pos: number[]; tgt: number[]; fov: number };

function track(keys: CamKey[]) {
  const ts = keys.map((k) => k.p);
  const col = (f: (k: CamKey) => number) => keys.map(f);
  const px = col((k) => k.pos[0]), py = col((k) => k.pos[1]), pz = col((k) => k.pos[2]);
  const tx = col((k) => k.tgt[0]), ty = col((k) => k.tgt[1]), tz = col((k) => k.tgt[2]);
  const fv = col((k) => k.fov);
  return (p: number, out: Out) => {
    out.pos[0] = hermite(px, ts, p); out.pos[1] = hermite(py, ts, p); out.pos[2] = hermite(pz, ts, p);
    out.tgt[0] = hermite(tx, ts, p); out.tgt[1] = hermite(ty, ts, p); out.tgt[2] = hermite(tz, ts, p);
    out.fov = hermite(fv, ts, p);
    return out;
  };
}

const story = track(CAM_KEYS);
const exit = track(EXIT_KEYS);

export function sampleCamera(p: number, out: Out) {
  if (p <= 1) return story(p, out);
  if (p <= 1 + HOLD) {                       // resting in the hall: only a slow optical push-in
    story(1, out);
    const t = (p - 1) / HOLD, e = t * t * (3 - 2 * t);
    out.fov += (HOLD_FOV - out.fov) * e;
    return out;
  }
  if (p <= P_CUT) return exit(p - HOLD, out);
  // the return: drift toward the pyramid and come to rest exactly on the opening frame
  const t = Math.min(1, (p - P_CUT) / (P_END - P_CUT));
  const e = 1 - Math.pow(1 - t, 2.4);
  const h = CAM_KEYS[0];
  out.pos[0] = h.pos[0]; out.pos[1] = h.pos[1]; out.pos[2] = RETURN_FROM_Z + (h.pos[2] - RETURN_FROM_Z) * e;
  out.tgt[0] = h.tgt[0]; out.tgt[1] = h.tgt[1]; out.tgt[2] = h.tgt[2];
  out.fov = h.fov;
  return out;
}
