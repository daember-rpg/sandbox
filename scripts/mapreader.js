/**
 * Reading any world map: which parts of the picture are sea, plains, forest, mountains, desert or snow.
 *
 *  1. The colours of the image are gathered into a dozen families, and each family is guessed.
 *  2. Maps drawn in ink on parchment have no blue sea: there the coastline is followed instead, and
 *     whatever is joined to the border of the picture is taken as sea.
 *  3. The GM corrects it on the map: "teach" (everything that looks like this is…), "fill" (all of this,
 *     up to the drawn line, is…), "paint" (right here is…).
 *
 * The result is a small recipe (the "profile") kept on the scene, so every player reads the same map.
 * Everything here is plain arithmetic on pixels: no Foundry, no PIXI.
 */
export const KINDS = ["plains", "water", "forest", "mountain", "desert", "snow", "ink"];
export const KIND = Object.fromEntries(KINDS.map((k, i) => [k, i]));
export const KIND_INFO = {
  water:    { label: "Sea & lakes", color: [38, 132, 210] }, plains: { label: "Plains", color: [158, 208, 78] }, forest: { label: "Forest", color: [22, 112, 48] },
  mountain: { label: "Mountains", color: [150, 84, 38] }, desert: { label: "Desert", color: [244, 196, 66] }, snow: { label: "Snow", color: [246, 250, 255] },
  ink:      { label: "Leave alone", color: [206, 60, 190] }
};
export const READ_LONG = 1024;

const lin = new Float32Array(256); for (let i = 0; i < 256; i++) { const c = i / 255; lin[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
const fl = (t) => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;

/** Per pixel: colour as the eye sees it (Lab, slightly smoothed) and how busy the drawing is there. */
export function features(px, w, h) {
  const n = w * h, L = new Float32Array(n), A = new Float32Array(n), B = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = lin[px[i * 4]], g = lin[px[i * 4 + 1]], b = lin[px[i * 4 + 2]];
    const x = fl((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505), y = fl(0.2126 * r + 0.7152 * g + 0.0722 * b), z = fl((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089);
    L[i] = 116 * y - 16; A[i] = 500 * (x - y); B[i] = 200 * (y - z);
  }
  const sharp = L.slice(), s = Math.max(1, Math.round(Math.max(w, h) / 700)), Ls = box(L, w, h, s), As = box(A, w, h, s), Bs = box(B, w, h, s);
  const big = Math.max(2, Math.round(Math.max(w, h) / 260)), mu = box(L, w, h, big), sq = new Float32Array(n);
  for (let i = 0; i < n; i++) sq[i] = L[i] * L[i];
  const m2 = box(sq, w, h, big), T = new Float32Array(n);
  for (let i = 0; i < n; i++) T[i] = Math.min(24, Math.sqrt(Math.max(0, m2[i] - mu[i] * mu[i])));
  return { w, h, L: Ls, A: As, B: Bs, T, sharp, mean: mu };
}
/** Box blur, twice. */
export function box(src, w, h, r) {
  let a = src, b = new Float32Array(src.length), c = new Float32Array(src.length); const k = 1 / (2 * r + 1);
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++) { const o = y * w; let s = 0; for (let x = -r; x <= r; x++) s += a[o + Math.max(0, Math.min(w - 1, x))]; for (let x = 0; x < w; x++) { b[o + x] = s * k; s += a[o + Math.min(w - 1, x + r + 1)] - a[o + Math.max(0, x - r)]; } }
    const d = pass ? c : new Float32Array(src.length);
    for (let x = 0; x < w; x++) { let s = 0; for (let y = -r; y <= r; y++) s += b[Math.max(0, Math.min(h - 1, y)) * w + x]; for (let y = 0; y < h; y++) { d[y * w + x] = s * k; s += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x]; } }
    a = d;
  }
  return a;
}
const WL = 0.6, WT = 0.8;
const gap = (F, i, p) => { const l = (F.L[i] - p[0]) * WL, a = F.A[i] - p[1], b = F.B[i] - p[2], t = (F.T[i] - p[3]) * WT; return Math.sqrt(l * l + a * a + b * b + t * t); };

/** What a colour most likely is, on a map painted in colour. */
function guess([L, a, b, T], greenL) {
  const C = Math.hypot(a, b), hue = (Math.atan2(b, a) * 180 / Math.PI + 360) % 360;
  if (L < 24 && C < 16) return hue > 90 && hue < 175 && C > 4 && T > 4 ? KIND.forest : KIND.ink;
  if (L > 87 && C < 9) return KIND.snow;
  if (C > 4.5 && hue > 172 && hue < 305) return KIND.water;
  if (C < 7) return L < 78 ? KIND.mountain : KIND.snow;
  if (hue >= 97 && hue <= 172) return L < greenL - 9 || (L < greenL - 4 && T > 7) ? KIND.forest : KIND.plains;
  if (hue >= 68 && hue < 97) return L > 72 && C > 14 && hue < 91 ? KIND.desert : L < 46 && T > 6 ? KIND.forest : KIND.plains;
  if (hue < 68 || hue > 330) return L < 70 && C > 9 ? KIND.mountain : KIND.desert;
  return KIND.plains;
}
/** The first reading: → { protos, style: "colour" | "ink", sea: Uint8Array | null, sure } */
export function autoRead(F) {
  const n = F.w * F.h; let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const take = (i) => [F.L[i], F.A[i], F.B[i], F.T[i]], common = Array.from({ length: 3000 }, () => take(Math.floor(rnd() * n)));
  // small but distinct colours (a mountain range, a desert) get a voice too
  const bins = new Map(); for (let k = 0; k < 60000; k++) { const i = Math.floor(rnd() * n), key = `${F.L[i] / 9 | 0},${F.A[i] / 7 | 0},${F.B[i] / 7 | 0}`, b = bins.get(key); if (!b) bins.set(key, [1, i]); else { b[0]++; if (b.length < 14) b.push(i); } }
  const pts = [...common]; for (const b of bins.values()) if (b[0] > 40) for (const i of b.slice(1)) pts.push(take(i));
  const dist = (p, q) => ((p[0] - q[0]) * WL) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2 + ((p[3] - q[3]) * WT) ** 2;
  const K = 18, mid = [pts[0].slice()];
  while (mid.length < K) { const d = pts.map(p => Math.min(...mid.map(m => dist(p, m)))), sum = d.reduce((x, y) => x + y, 0); let t = rnd() * sum, j = 0; while (j < d.length - 1 && (t -= d[j]) > 0) j++; mid.push(pts[j].slice()); }
  const size = new Array(K).fill(0);
  for (let it = 0; it < 14; it++) {
    const acc = mid.map(() => [0, 0, 0, 0, 0]);
    for (const p of pts) { let b = 0, bd = Infinity; mid.forEach((m, j) => { const d = dist(p, m); if (d < bd) { bd = d; b = j; } }); const a = acc[b]; for (let k = 0; k < 4; k++) a[k] += p[k]; a[4]++; }
    acc.forEach((a, j) => { size[j] = a[4]; if (a[4]) mid[j] = [a[0] / a[4], a[1] / a[4], a[2] / a[4], a[3] / a[4]]; });
  }
  const hueOf = (m) => (Math.atan2(m[2], m[1]) * 180 / Math.PI + 360) % 360, share = (fn) => common.reduce((s, p) => { let b = 0, bd = Infinity; mid.forEach((m, j) => { const d = dist(p, m); if (d < bd) { bd = d; b = j; } }); return s + (fn(mid[b]) ? 1 : 0); }, 0) / common.length;
  const greens = mid.map((m, j) => [m, size[j]]).filter(([m]) => hueOf(m) > 85 && hueOf(m) < 172 && Math.hypot(m[1], m[2]) > 7), gs = greens.reduce((s, [, k]) => s + k, 0);
  const greenL = gs ? greens.reduce((s, [m, k]) => s + m[0] * k, 0) / gs : 55;
  const blue = share(m => guess(m, greenL) === KIND.water), green = share(m => hueOf(m) > 100 && hueOf(m) < 172 && Math.hypot(m[1], m[2]) > 9);
  const style = blue < 0.05 && green < 0.10 ? "ink" : "colour";
  const protos = mid.map(m => [...m.map(v => +v.toFixed(1)), style === "ink" ? (m[0] < 38 ? KIND.ink : KIND.plains) : guess(m, greenL), 0]);
  let sea = null, sure = blue > 0.05;
  if (style === "ink" || blue < 0.03) { sea = outerSea(F); sure = !!sea; }
  return { protos, style, sea, sure };
}
/** Drawn lines: clearly darker than the paper around them. Widened a touch, so small gaps don't leak. */
export function lines(F, grow = 1) {
  const n = F.w * F.h, d = new Uint8Array(n);
  for (let i = 0; i < n; i++) d[i] = F.sharp[i] < F.mean[i] - 8 || F.sharp[i] < 30 ? 1 : 0;
  return grow ? widen(d, F.w, F.h, grow) : d;
}
export function widen(src, w, h, r = 1) {
  let a = src;
  for (let k = 0; k < r; k++) { const o = a.slice(); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (a[i]) continue; if ((x && a[i - 1]) || (x < w - 1 && a[i + 1]) || (y && a[i - w]) || (y < h - 1 && a[i + w])) o[i] = 1; } a = o; }
  return a;
}
/** Spread from the seeds over everything `open` allows. */
export function flood(w, h, seeds, open) {
  const out = new Uint8Array(w * h), stack = new Int32Array(w * h); let top = 0, count = 0;
  for (const i of seeds) if (!out[i] && open(i)) { out[i] = 1; stack[top++] = i; }
  while (top) {
    const i = stack[--top], x = i % w; count++;
    for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < w * h && !out[j] && open(j)) { out[j] = 1; stack[top++] = j; }
  }
  return { area: out, count };
}
/** The sea of an ink map: what is joined to the border without crossing a drawn line. A frame around the map is stepped over. */
function outerSea(F) {
  const { w, h } = F;
  for (const grow of [1, 2, 3]) {
    const wall = lines(F, grow);
    for (const inset of [0, 0.03, 0.06]) {
      const dx = Math.round(w * inset), dy = Math.round(h * inset), seeds = [];
      for (let x = dx; x < w - dx; x += 2) seeds.push(dy * w + x, (h - 1 - dy) * w + x);
      for (let y = dy; y < h - dy; y += 2) seeds.push(y * w + dx, y * w + w - 1 - dx);
      const { area, count } = flood(w, h, seeds, i => !wall[i]), part = count / (w * h);
      if (part > 0.12 && part < 0.86 && middle(area, w, h) < 0.55) return widen(area, w, h, grow + 1);
    }
  }
  return null;
}
const middle = (a, w, h) => { let s = 0, n = 0; for (let y = Math.floor(h * 0.3); y < h * 0.7; y += 3) for (let x = Math.floor(w * 0.3); x < w * 0.7; x += 3) { n++; s += a[y * w + x]; } return s / n; };

/** Sort every pixel. protos: [L, a, b, busy, kind, taught by the GM]; hand: 0 = nothing said, else kind + 1. */
export function classify(F, protos, hand = null) {
  const n = F.w * F.h, out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (hand?.[i]) { out[i] = hand[i] - 1; continue; }
    let best = 0, bd = Infinity;
    for (const p of protos) { let d = gap(F, i, p); if (p[5]) d = Math.max(0, d - 4) * 0.6; if (d < bd) { bd = d; best = p[4]; } }
    out[i] = best;
  }
  // lone specks follow their neighbours
  const fin = out.slice(), { w, h } = F;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x, a = out[i - 1]; if (a !== out[i] && a === out[i + 1] && a === out[i - w] && a === out[i + w] && !hand?.[i]) fin[i] = a; }
  return fin;
}
/** The colour at a point, for teaching. */
export function sampleAt(F, x, y, kind) {
  const r = 2, v = [0, 0, 0, 0]; let n = 0;
  for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) { const a = x + i, b = y + j; if (a < 0 || b < 0 || a >= F.w || b >= F.h) continue; const k = b * F.w + a; v[0] += F.L[k]; v[1] += F.A[k]; v[2] += F.B[k]; v[3] += F.T[k]; n++; }
  return [...v.map(q => +(q / n).toFixed(1)), kind, 1];
}
/** "All of this": from a point, up to the drawn line or a clearly different colour. null when it leaks everywhere. */
export function fillFrom(F, x, y) {
  const i0 = y * F.w + x, p = [F.L[i0], F.A[i0], F.B[i0], F.T[i0]], wall = lines(F, 1);
  const { area, count } = flood(F.w, F.h, [i0], i => !wall[i] && Math.hypot((F.L[i] - p[0]) * WL, F.A[i] - p[1], F.B[i] - p[2]) < 20);
  if (count < 12) return { area: null, why: "small" };
  if (count > F.w * F.h * 0.85) return { area: null, why: "leak" };
  return { area: widen(area, F.w, F.h, 2) };
}
export function shares(cls) { const c = new Array(KINDS.length).fill(0); for (let i = 0; i < cls.length; i += 3) c[cls[i]]++; const n = c.reduce((a, b) => a + b, 0); return Object.fromEntries(KINDS.map((k, i) => [k, c[i] / n])); }

/* ---------------------------------------------------------------- pictures in the browser */
export async function imagePixels(src, long) {
  const img = new Image(); img.crossOrigin = "anonymous"; img.src = src; await img.decode();
  const k = Math.min(1, long / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
  const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(img, 0, 0, w, h);
  return { px: x.getImageData(0, 0, w, h).data, w, h, iw: img.naturalWidth, ih: img.naturalHeight };
}
/** What was painted by hand, as a tiny picture (and back). */
export function packHand(hand, w, h) {
  if (!hand || !hand.some(v => v)) return null;
  const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"), d = x.createImageData(w, h);
  for (let i = 0; i < w * h; i++) { d.data[i * 4] = hand[i] * 30; d.data[i * 4 + 3] = 255; }
  x.putImageData(d, 0, 0); return c.toDataURL("image/png");
}
export async function unpackHand(url, w, h) {
  if (!url) return null;
  const img = new Image(); img.src = url; await img.decode();
  const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d", { willReadFrequently: true }); x.imageSmoothingEnabled = false; x.drawImage(img, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, out = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) out[i] = Math.round(d[i * 4] / 30); return out;
}
/** Read a picture with a saved profile. */
export async function readWith(src, profile, long = READ_LONG) {
  const { px, w, h } = await imagePixels(src, long), F = features(px, w, h);
  return { F, px, w, h, cls: classify(F, profile.protos, await unpackHand(profile.hand, w, h)) };
}
