// Procedural PBR textures generated at load time (no external image requests).
import * as THREE from 'three';
import { mulberry32 } from './layout';

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** Tileable value-noise fBm on the unit square. */
export class Fbm {
  private tables: Float32Array[] = [];
  private freqs: number[] = [];
  constructor(base: number, octaves: number, seed: number) {
    const rnd = mulberry32(seed);
    for (let o = 0; o < octaves; o++) {
      const f = base << o;
      const t = new Float32Array(f * f);
      for (let i = 0; i < t.length; i++) t[i] = rnd();
      this.tables.push(t); this.freqs.push(f);
    }
  }
  at(u: number, v: number, sx = 1, sy = 1): number {
    let sum = 0, amp = 0.5, norm = 0;
    for (let o = 0; o < this.tables.length; o++) {
      const f = this.freqs[o], t = this.tables[o];
      const x = u * f * sx, y = v * f * sy;
      const x0 = Math.floor(x), y0 = Math.floor(y);
      let fx = x - x0, fy = y - y0;
      fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
      const xa = ((x0 % f) + f) % f, xb = (xa + 1) % f;
      const ya = ((y0 % f) + f) % f, yb = (ya + 1) % f;
      const a = t[ya * f + xa], b = t[ya * f + xb], c = t[yb * f + xa], d = t[yb * f + xb];
      sum += amp * (a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy);
      norm += amp; amp *= 0.5;
    }
    return sum / norm;
  }
}

const sstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function dataTex(data: Uint8Array, size: number, srgb: boolean, aniso: number) {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = aniso;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

export interface StoneTextures { albedo: THREE.Texture; normal: THREE.Texture; orm: THREE.Texture }

/**
 * Weathered sandstone / limestone, after a photogrammetry reference: matte, fine-grained, softly mottled,
 * with faint bedding lines. Albedo, normal, and a packed map — AO (R), roughness (G), weathering field (B).
 * The dark weathering patches are applied per stone in the shader from the B channel.
 */
export async function makeStone(size: number, aniso: number, onStep: (f: number) => void): Promise<StoneTextures> {
  const tone = new Fbm(2, 4, 51), med = new Fbm(6, 5, 11), fine = new Fbm(48, 3, 77), grain = new Fbm(160, 2, 5);
  const bed = new Fbm(3, 4, 23), speck = new Fbm(90, 2, 37), grunge = new Fbm(4, 6, 61), warp = new Fbm(3, 3, 19), hue = new Fbm(3, 3, 83);
  const H = new Float32Array(size * size);
  const alb = new Uint8Array(size * size * 4), nor = new Uint8Array(size * size * 4), orm = new Uint8Array(size * size * 4);
  const toS = (c: number) => Math.round(255 * Math.min(1, Math.max(0, c)));
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size, i = y * size + x;
      const m = med.at(u, v), f = fine.at(u, v), gr = grain.at(u, v);
      const bd = bed.at(u, v, 1, 11);                         // bedding / tooling lines
      const sp = sstep(0.7, 0.82, speck.at(u, v));            // sparse dark specks
      const h = m * 0.5 + f * 0.24 + gr * 0.1 + bd * 0.16 - sp * 0.12;
      H[i] = h;
      const t = tone.at(u, v) * 0.65 + m * 0.35;
      const hu = hue.at(u, v);
      // sandstone palette (sRGB): grey-beige → warm buff
      let r = 0.62 + 0.2 * t + 0.035 * (hu - 0.5), g = 0.555 + 0.19 * t, bl = 0.455 + 0.165 * t - 0.05 * (hu - 0.5);
      const shade = (0.9 + 0.2 * h) * (0.955 + 0.09 * gr) * (1 - 0.2 * sp) * (0.97 + 0.06 * bd);
      r *= shade; g *= shade; bl *= shade;
      alb[i * 4] = toS(r); alb[i * 4 + 1] = toS(g); alb[i * 4 + 2] = toS(bl); alb[i * 4 + 3] = 255;
      const w = warp.at(u, v) * 0.22;
      const gg = grunge.at(u + w, v + w * 0.7) * 0.82 + f * 0.18;
      orm[i * 4] = toS(1 - 0.3 * (1 - sstep(0.3, 0.55, h)) - 0.2 * sp);
      orm[i * 4 + 1] = toS(0.88 + 0.1 * gr);
      orm[i * 4 + 2] = toS(gg);
      orm[i * 4 + 3] = 255;
    }
    if ((y & 127) === 127) { onStep((y / size) * 0.8); await tick(); }
  }
  const str = size * 0.0085;
  for (let y = 0; y < size; y++) {
    const ya = ((y - 1 + size) % size) * size, yb = ((y + 1) % size) * size;
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const dx = (H[y * size + ((x + 1) % size)] - H[y * size + ((x - 1 + size) % size)]) * str;
      const dy = (H[yb + x] - H[ya + x]) * str;
      const l = 1 / Math.hypot(dx, dy, 1);
      nor[i * 4] = toS(-dx * l * 0.5 + 0.5); nor[i * 4 + 1] = toS(-dy * l * 0.5 + 0.5); nor[i * 4 + 2] = toS(l * 0.5 + 0.5); nor[i * 4 + 3] = 255;
    }
  }
  onStep(1); await tick();
  return { albedo: dataTex(alb, size, true, aniso), normal: dataTex(nor, size, false, aniso), orm: dataTex(orm, size, false, aniso) };
}

/** Wind-ripple normal map for the sand. */
export function makeSandNormal(size: number, aniso: number): THREE.Texture {
  const warp = new Fbm(3, 4, 5), grain = new Fbm(48, 3, 9), amp = new Fbm(4, 2, 15);
  const H = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    const w = warp.at(u, v) * 2.4;
    const s = Math.sin((v * 13 + w) * Math.PI * 2);
    const ridge = 1 - Math.pow(Math.abs(s), 0.7);
    H[y * size + x] = ridge * (0.35 + 0.65 * amp.at(u, v)) * 0.7 + grain.at(u, v) * 0.22;
  }
  const nor = new Uint8Array(size * size * 4);
  const str = size * 0.012;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x;
    const dx = (H[y * size + ((x + 1) % size)] - H[y * size + ((x - 1 + size) % size)]) * str;
    const dy = (H[((y + 1) % size) * size + x] - H[((y - 1 + size) % size) * size + x]) * str;
    const l = 1 / Math.hypot(dx, dy, 1);
    nor[i * 4] = Math.round((-dx * l * 0.5 + 0.5) * 255); nor[i * 4 + 1] = Math.round((-dy * l * 0.5 + 0.5) * 255);
    nor[i * 4 + 2] = Math.round((l * 0.5 + 0.5) * 255); nor[i * 4 + 3] = 255;
  }
  return dataTex(nor, size, false, aniso);
}

/** Large-scale tonal variation for the desert floor. */
export function makeSandMacro(size: number): THREE.Texture {
  const a = new Fbm(5, 5, 3), b = new Fbm(11, 3, 8);
  const d = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size, i = (y * size + x) * 4;
    const t = a.at(u, v) * 0.7 + b.at(u, v) * 0.3;
    const k = 0.86 + 0.26 * t;
    d[i] = Math.min(255, 255 * k); d[i + 1] = Math.min(255, 250 * k); d[i + 2] = Math.min(255, 240 * (k - 0.02)); d[i + 3] = 255;
  }
  const t = dataTex(d, size, true, 1);
  return t;
}

/** Sunk-relief height map: registers of glyph columns and a few standing figures. White = surface, dark = carved. */
export function makeRelief(size: number, aniso: number): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const rnd = mulberry32(1922);
  const U = size / 16; // pixels per world unit
  g.fillStyle = '#fff'; g.fillRect(0, 0, size, size);
  g.fillStyle = '#000'; g.strokeStyle = '#000'; g.lineCap = 'round'; g.lineJoin = 'round';
  const lw = U * 0.07;
  const glyph = (cx: number, cy: number, s: number) => {
    const k = Math.floor(rnd() * 14);
    g.lineWidth = lw;
    g.beginPath();
    switch (k) {
      case 0: g.arc(cx, cy, s * 0.36, 0, 7); g.fill(); break;                                   // sun disc
      case 1: g.arc(cx, cy, s * 0.34, 0, 7); g.stroke(); g.beginPath(); g.arc(cx, cy, s * 0.08, 0, 7); g.fill(); break; // ra
      case 2: g.arc(cx, cy + s * 0.2, s * 0.42, Math.PI, 0); g.closePath(); g.fill(); break;     // loaf
      case 3: for (let i = 0; i < 3; i++) { g.moveTo(cx - s * 0.45, cy + (i - 1) * s * 0.26); for (let j = 0; j < 4; j++) g.lineTo(cx - s * 0.45 + (j + 0.5) * s * 0.225, cy + (i - 1) * s * 0.26 + (j % 2 ? 0.08 : -0.08) * s), g.lineTo(cx - s * 0.45 + (j + 1) * s * 0.225, cy + (i - 1) * s * 0.26); } g.stroke(); break; // water
      case 4: g.rect(cx - s * 0.4, cy - s * 0.16, s * 0.8, s * 0.32); g.fill(); break;            // pool
      case 5: g.ellipse(cx, cy, s * 0.44, s * 0.2, 0, 0, 7); g.stroke(); g.beginPath(); g.arc(cx, cy, s * 0.1, 0, 7); g.fill(); break; // eye
      case 6: g.ellipse(cx, cy - s * 0.2, s * 0.15, s * 0.2, 0, 0, 7); g.stroke(); g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx, cy + s * 0.45); g.moveTo(cx - s * 0.28, cy + s * 0.08); g.lineTo(cx + s * 0.28, cy + s * 0.08); g.stroke(); break; // ankh
      case 7: g.moveTo(cx - s * 0.08, cy + s * 0.45); g.lineTo(cx - s * 0.08, cy - s * 0.1); g.quadraticCurveTo(cx - s * 0.05, cy - s * 0.5, cx + s * 0.22, cy - s * 0.42); g.quadraticCurveTo(cx + s * 0.1, cy - s * 0.2, cx + s * 0.06, cy - s * 0.05); g.lineTo(cx + s * 0.06, cy + s * 0.45); g.closePath(); g.fill(); break; // reed
      case 8: g.ellipse(cx - s * 0.05, cy + s * 0.05, s * 0.3, s * 0.2, -0.25, 0, 7); g.fill(); g.beginPath(); g.arc(cx + s * 0.27, cy - s * 0.22, s * 0.11, 0, 7); g.fill(); g.beginPath(); g.moveTo(cx - s * 0.05, cy + s * 0.2); g.lineTo(cx - s * 0.05, cy + s * 0.45); g.moveTo(cx + s * 0.08, cy + s * 0.2); g.lineTo(cx + s * 0.08, cy + s * 0.45); g.moveTo(cx - s * 0.3, cy + s * 0.1); g.lineTo(cx - s * 0.46, cy + s * 0.32); g.stroke(); break; // bird
      case 9: g.moveTo(cx - s * 0.42, cy + s * 0.25); g.bezierCurveTo(cx - s * 0.2, cy - s * 0.3, cx, cy + s * 0.5, cx + s * 0.2, cy - s * 0.05); g.bezierCurveTo(cx + s * 0.3, cy - s * 0.3, cx + s * 0.42, cy - s * 0.25, cx + s * 0.42, cy - s * 0.38); g.stroke(); break; // serpent
      case 10: g.arc(cx, cy - s * 0.05, s * 0.4, 0, Math.PI); g.closePath(); g.fill(); break;     // basket
      case 11: g.moveTo(cx, cy - s * 0.42); g.lineTo(cx + s * 0.38, cy + s * 0.36); g.lineTo(cx - s * 0.38, cy + s * 0.36); g.closePath(); g.stroke(); break; // mound
      case 12: g.rect(cx - s * 0.1, cy - s * 0.45, s * 0.2, s * 0.9); g.fill(); g.beginPath(); for (let i = 0; i < 3; i++) { g.moveTo(cx - s * 0.3, cy - s * 0.3 + i * s * 0.14); g.lineTo(cx + s * 0.3, cy - s * 0.3 + i * s * 0.14); } g.stroke(); break; // djed
      default: g.moveTo(cx - s * 0.4, cy); g.lineTo(cx + s * 0.4, cy); g.moveTo(cx - s * 0.4, cy + s * 0.2); g.lineTo(cx + s * 0.4, cy + s * 0.2); g.stroke(); break; // two lands
    }
  };
  const figure = (x: number, y: number, hgt: number, dir: number) => {
    // stylised striding figure, facing dir (+1 right / −1 left); (x, y) = feet centre
    const s = hgt;
    g.save(); g.translate(x, y); g.scale(dir, 1);
    g.beginPath(); g.arc(0.02 * s, -0.9 * s, 0.062 * s, 0, 7); g.fill();                    // head
    g.beginPath(); g.moveTo(-0.07 * s, -0.975 * s); g.lineTo(0.02 * s, -1.06 * s); g.lineTo(0.11 * s, -0.975 * s); g.closePath(); g.fill(); // crown
    g.beginPath(); g.moveTo(-0.15 * s, -0.8 * s); g.lineTo(0.15 * s, -0.8 * s); g.lineTo(0.07 * s, -0.52 * s); g.lineTo(-0.07 * s, -0.52 * s); g.closePath(); g.fill(); // torso
    g.beginPath(); g.moveTo(-0.08 * s, -0.52 * s); g.lineTo(0.08 * s, -0.52 * s); g.lineTo(0.17 * s, -0.3 * s); g.lineTo(-0.11 * s, -0.3 * s); g.closePath(); g.fill(); // kilt
    g.lineWidth = 0.05 * s;
    g.beginPath(); g.moveTo(-0.05 * s, -0.3 * s); g.lineTo(-0.1 * s, -0.02 * s); g.lineTo(-0.02 * s, -0.02 * s); g.moveTo(0.08 * s, -0.3 * s); g.lineTo(0.16 * s, -0.02 * s); g.lineTo(0.25 * s, -0.02 * s); g.stroke(); // legs
    g.lineWidth = 0.04 * s;
    g.beginPath(); g.moveTo(0.13 * s, -0.78 * s); g.lineTo(0.3 * s, -0.62 * s); g.lineTo(0.36 * s, -0.72 * s); g.moveTo(-0.13 * s, -0.78 * s); g.lineTo(-0.2 * s, -0.5 * s); g.stroke(); // arms
    g.lineWidth = 0.022 * s;
    g.beginPath(); g.moveTo(0.36 * s, -0.98 * s); g.lineTo(0.36 * s, -0.02 * s); g.stroke();  // staff
    g.restore();
  };
  const regs = 4, RH = size / regs, cols = 16, CW = size / cols;
  for (let r = 0; r < regs; r++) {
    const y0 = r * RH;
    g.fillRect(0, y0 + RH * 0.035, size, U * 0.06);
    g.fillRect(0, y0 + RH * 0.075, size, U * 0.035);
    const figs = new Set<number>();
    const f1 = 1 + Math.floor(rnd() * 5), f2 = 8 + Math.floor(rnd() * 5);
    figs.add(f1); figs.add(f1 + 1); figs.add(f2); figs.add(f2 + 1);
    figure((f1 + 1) * CW, y0 + RH * 0.97, RH * 0.78, 1);
    figure((f2 + 1) * CW, y0 + RH * 0.97, RH * 0.78, -1);
    for (let cI = 0; cI < cols; cI++) {
      if (figs.has(cI)) continue;
      const x0 = cI * CW;
      g.fillRect(x0 + CW * 0.02, y0 + RH * 0.13, U * 0.03, RH * 0.82);
      const n = 4;
      for (let k = 0; k < n; k++) {
        if (rnd() < 0.2) continue;
        glyph(x0 + CW * 0.53, y0 + RH * (0.21 + (k * 0.76) / (n - 1) * 0.92), CW * 0.62);
      }
    }
  }
  // Soften the carving edges with ONE blur pass over the finished drawing. (A canvas filter set while drawing
  // is applied to every single shape, which made this step by far the slowest part of loading.)
  let src: HTMLCanvasElement = c;
  try {
    const c2 = document.createElement('canvas');
    c2.width = c2.height = size;
    const g2 = c2.getContext('2d')!;
    if ('filter' in g2) { (g2 as any).filter = `blur(${(U * 0.014).toFixed(2)}px)`; g2.drawImage(c, 0, 0); src = c2; }
  } catch { /* unblurred is fine */ }
  const img = src.getContext('2d')!.getImageData(0, 0, size, size).data;
  const red = new Uint8Array(size * size);
  for (let i = 0; i < red.length; i++) red[i] = img[i * 4];
  const t = new THREE.DataTexture(red, size, size, THREE.RedFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = aniso; t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  c.width = c.height = 0;
  if (src !== c) src.width = src.height = 0;
  return t;
}
