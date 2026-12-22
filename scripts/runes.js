/**
 * The scripts a circle of protection can be written in. Every script is a real cipher: one glyph per
 * letter, always the same one, so the runes around a circle truly spell its inscription — a player can
 * decipher it by hand, and a character who knows the language simply reads it.
 *
 * Glyphs are strokes in a box from -0.5 to 0.5 (y down), drawn both on the map (PIXI) and in windows (SVG).
 */
const L = (...p) => ({ p });                                   // a line through points
const dot = (x, y, r = 0.07) => ({ dot: [x, y, r] });
const ringAt = (x, y, r, n = 14) => ({ p: Array.from({ length: n + 1 }, (_, i) => [x + Math.cos(i / n * 6.2832) * r, y + Math.sin(i / n * 6.2832) * r]) });
const curve = (fn, n = 14) => ({ p: Array.from({ length: n + 1 }, (_, i) => fn(i / n)) });
const arc = (x, y, r, a0, a1, n = 12) => curve(t => [x + Math.cos(a0 + (a1 - a0) * t) * r, y + Math.sin(a0 + (a1 - a0) * t) * r], n);

/* ---- one alphabet per script: letter number (0–25) → strokes */
const stem = (x = 0) => L([x, -0.5], [x, 0.5]);
const DWARVEN = [
  [stem(-0.15), L([-0.15, -0.5], [0.22, -0.26]), L([-0.15, -0.2], [0.22, 0.04])],
  [stem(-0.2), L([-0.2, -0.5], [0.2, -0.25], [-0.2, 0], [0.2, 0.25], [-0.2, 0.5])],
  [L([0.2, -0.36], [-0.2, 0], [0.2, 0.36])],
  [L([-0.3, -0.5], [-0.3, 0.5], [0.3, -0.5], [0.3, 0.5], [-0.3, -0.5])],
  [L([-0.3, 0.5], [-0.3, -0.5], [0, -0.2], [0.3, -0.5], [0.3, 0.5])],
  [stem(-0.15), L([-0.15, -0.12], [0.25, -0.48]), L([-0.15, 0.16], [0.25, -0.2])],
  [L([-0.3, -0.45], [0.3, 0.45]), L([0.3, -0.45], [-0.3, 0.45])],
  [stem(-0.25), stem(0.25), L([-0.25, -0.17], [0.25, 0.17])],
  [stem()],
  [L([0.05, -0.42], [-0.25, -0.17], [0.05, 0.08]), L([-0.05, -0.08], [0.25, 0.17], [-0.05, 0.42])],
  [stem(-0.1), L([-0.1, 0.06], [0.27, -0.42])],
  [stem(-0.1), L([-0.1, -0.5], [0.22, -0.18])],
  [L([-0.3, 0.5], [-0.3, -0.5], [0.3, 0]), L([0.3, 0.5], [0.3, -0.5], [-0.3, 0])],
  [stem(), L([-0.22, -0.16], [0.22, 0.16])],
  [L([-0.28, 0.5], [0.25, -0.15], [0, -0.5], [-0.25, -0.15], [0.28, 0.5])],
  [L([0.22, -0.24], [-0.2, -0.5], [-0.2, 0.5], [0.22, 0.24])],
  [stem(), L([-0.26, -0.5], [-0.26, -0.2], [0, 0.02]), L([0.26, -0.5], [0.26, -0.2], [0, 0.02])],
  [stem(-0.2), L([-0.2, -0.5], [0.2, -0.25], [-0.2, 0], [0.25, 0.5])],
  [L([0.2, -0.5], [-0.17, -0.2], [0.17, 0.17], [-0.2, 0.5])],
  [stem(), L([-0.27, -0.24], [0, -0.5], [0.27, -0.24])],
  [L([-0.25, 0.5], [-0.25, -0.5], [0.25, -0.2], [0.25, 0.5])],
  [stem(-0.15), L([-0.15, -0.12], [0.25, -0.48]), dot(0.16, 0.1)],
  [stem(-0.2), L([-0.2, -0.5], [0.2, -0.25], [-0.2, 0])],
  [stem(), L([-0.28, -0.48], [0, -0.1], [0.28, -0.48])],
  [stem(), L([0, -0.5], [0.24, -0.28]), L([0, 0.5], [-0.24, 0.28])],
  [stem(), L([-0.28, 0.48], [0, 0.1], [0.28, 0.48])]
];
const ELVEN = (i) => {
  const a = i % 4, b = Math.floor(i / 4) % 3, c = Math.floor(i / 12) % 3, out = [];
  out.push(a === 0 ? arc(0.12, 0, 0.36, 1.9, 4.4) : a === 1 ? arc(-0.12, 0, 0.36, -1.25, 1.25)
    : a === 2 ? curve(t => [Math.sin(t * 6.283) * 0.2, t * 0.8 - 0.4]) : curve(t => [t * 0.56 - 0.28, Math.sin(t * 6.283) * 0.2]));
  if (b === 1) out.push(arc(0, -0.36, 0.14, 0.4, 5.6)); else if (b === 2) out.push(curve(t => [-0.22 + t * 0.44, -0.4 - Math.sin(t * 3.14) * 0.1]));
  if (c === 0) out.push(curve(t => [0.02 + t * 0.26, 0.34 + Math.sin(t * 2.6) * 0.14])); else if (c === 1) out.push(dot(0, 0.03, 0.06), dot(0, 0.46, 0.05)); else out.push(arc(0, 0.32, 0.13, 2.6, 7.6));
  return out;
};
const DRACONIC = (i) => {
  const n = 1 + i % 3, cross = Math.floor(i / 3) % 3, tail = Math.floor(i / 9) % 3, out = [];
  for (let k = 0; k < n; k++) { const x = (k - (n - 1) / 2) * 0.22; out.push({ p: curve(t => [x + 0.17 - t * 0.34 + Math.sin(t * 3.14) * 0.05, -0.46 + t * 0.86]).p, taper: true }); }
  if (cross === 1) out.push({ p: [[-0.36, -0.14], [0.02, -0.04], [0.36, 0.1]], taper: true }); else if (cross === 2) out.push({ p: [[0.36, -0.32], [0.06, -0.36], [-0.3, -0.24]], taper: true });
  if (tail === 1) out.push({ p: [[-0.34, 0.42], [0, 0.5], [0.34, 0.36]], taper: true }); else if (tail === 2) out.push(dot(0.28, 0.32, 0.075));
  return out;
};
const CELESTIAL = (i) => {
  const shapes = [[[-0.26, -0.36], [0, 0.36], [0.26, -0.36]], [[-0.26, 0.36], [0, -0.36], [0.26, 0.36]], [[0, -0.4], [0, 0.4]], [[-0.26, -0.34], [0.26, -0.34], [-0.26, 0.34], [0.26, 0.34]], [[-0.26, -0.3], [0.26, 0], [-0.26, 0.3]], [[0.24, -0.36], [-0.2, -0.36], [-0.2, 0.36], [0.24, 0.36]]];
  const s = shapes[i % 6], e = Math.floor(i / 6), out = [];
  const [a, b] = [s[0], s.at(-1)];
  out.push(L(...s), ringAt(...a, 0.085), ringAt(...b, 0.085));
  if (e === 1) out.push(dot(0, -0.02, 0.07)); else if (e === 2) out.push(L([-0.3, 0.04], [0.3, 0.04])); else if (e === 3) out.push(ringAt(0, 0, 0.12)); else if (e === 4) out.push(L([0, -0.5], [0, 0.5]), dot(0.26, 0, 0.05));
  return out;
};
const DRUIDIC = (i) => {
  const bark = curve(t => [Math.sin(t * 5) * 0.025, t - 0.5]);
  if (i === 25) return [bark, L([-0.24, -0.24], [0.24, 0.24]), L([0.24, -0.24], [-0.24, 0.24])];
  const n = 1 + i % 5, side = Math.floor(i / 5), out = [bark];
  for (let k = 0; k < n; k++) {
    const y = (k - (n - 1) / 2) * 0.17;
    out.push(side === 0 ? L([0, y], [0.3, y - 0.05]) : side === 1 ? L([0, y], [-0.3, y - 0.05]) : side === 2 ? L([-0.26, y + 0.12], [0.26, y - 0.12]) : side === 3 ? L([-0.2, y], [0.2, y]) : L([-0.24, y - 0.1], [0, y + 0.03], [0.24, y - 0.1]));
  }
  return out;
};
const poly = (n, r, turn = -Math.PI / 2) => ({ p: Array.from({ length: n + 1 }, (_, k) => [Math.cos(turn + k / n * 6.2832) * r, Math.sin(turn + k / n * 6.2832) * r]) });
const ARCANE = (i) => {
  const s = i % 5, m = Math.floor(i / 5), r = 0.4;
  const out = [s === 0 ? ringAt(0, 0, 0.36, 22) : s === 1 ? poly(3, 0.44) : s === 2 ? poly(4, r, Math.PI / 4) : s === 3 ? poly(4, 0.44) : poly(3, 0.44, Math.PI / 2)];
  if (m === 0) out.push(dot(0, 0, 0.075)); else if (m === 1) out.push(L([-0.42, 0], [0.42, 0])); else if (m === 2) out.push(L([0, -0.5], [0, 0.5])); else if (m === 3) out.push(ringAt(0, 0, 0.14)); else if (m === 4) out.push(L([-0.3, 0.3], [0.3, -0.3]), dot(-0.36, -0.36, 0.05)); else out.push(L([-0.42, 0], [0.42, 0]), L([0, -0.5], [0, 0.5]));
  return out;
};
const INFERNAL = (i) => {
  const a = i % 3, b = Math.floor(i / 3) % 3, c = Math.floor(i / 9) % 3, out = [stem()];
  out.push(a === 0 ? L([-0.24, -0.5], [-0.2, -0.2], [0.2, -0.2], [0.24, -0.5]) : a === 1 ? L([-0.02, -0.5], [0.26, -0.42], [0.12, -0.18]) : arc(0, -0.34, 0.2, -0.2, 3.34));
  if (b === 1) out.push(L([-0.26, 0.04], [0.26, 0.04])); else if (b === 2) out.push(L([-0.26, -0.08], [0, 0.08], [0.26, -0.08]));
  out.push(c === 0 ? L([-0.18, 0.3], [0, 0.5], [0.18, 0.3]) : c === 1 ? arc(0.13, 0.36, 0.14, 3.14, 6.6) : L([-0.2, 0.44], [0.2, 0.24]));
  return out;
};
const TIDAL = (i) => {
  const n = 1 + i % 3, a = Math.floor(i / 3) % 3, b = Math.floor(i / 9) % 3, out = [];
  for (let k = 0; k < n; k++) { const y = 0.08 + (k - (n - 1) / 2) * 0.22; out.push(curve(t => [t * 0.6 - 0.3, y + Math.sin(t * 9.4) * 0.075])); }
  if (a === 1) out.push(dot(0, -0.4, 0.075)); else if (a === 2) out.push(arc(0, -0.28, 0.18, 3.3, 6.12));
  if (b === 1) out.push(curve(t => [Math.cos(t * 8) * 0.15 * t + 0.24, Math.sin(t * 8) * 0.15 * t - 0.3])); else if (b === 2) out.push(L([-0.3, -0.42], [-0.3, 0.46]));
  return out;
};

export const SCRIPTS = {
  dwarven:   { label: "Dwarven",   color: 0xf0a63c, pitch: 0.75, glyph: (i) => DWARVEN[i],  w: 0.115, langs: ["dwarven"], tongue: "Dwarven" },
  elven:     { label: "Elven",     color: 0xb9f0d2, pitch: 1.12, glyph: ELVEN,     w: 0.095, langs: ["elven", "elvish"], tongue: "Elven" },
  draconic:  { label: "Draconic",  color: 0xff6a34, pitch: 0.67, glyph: DRACONIC,  w: 0.120, langs: ["draconic"], tongue: "Draconic" },
  celestial: { label: "Celestial", color: 0xffeeb8, pitch: 1.33, glyph: CELESTIAL, w: 0.090, langs: ["empyrean", "celestial"], tongue: "Empyrean" },
  druidic:   { label: "Druidic",   color: 0x9fdc5c, pitch: 0.90, glyph: DRUIDIC,   w: 0.090, langs: ["wildsong", "druidic"], tongue: "Wildsong" },
  arcane:    { label: "Arcane",    color: 0xa9a2ff, pitch: 1.00, glyph: ARCANE,    w: 0.075, langs: [], skill: "arcana", tongue: "arcane signs" },
  infernal:  { label: "Infernal",  color: 0xff4a52, pitch: 0.60, glyph: INFERNAL,  w: 0.100, langs: ["diabolic", "infernal"], tongue: "Diabolic" },
  tidal:     { label: "Tidal",     color: 0x6fd6f2, pitch: 0.95, glyph: TIDAL,     w: 0.085, langs: ["thalassic", "aquan"], tongue: "Thalassic" }
};
export const scriptOf = (w) => SCRIPTS[w?.script] ? w.script : "dwarven";
export const colorOf = (w) => /^#[0-9a-f]{6}$/i.test(w?.color ?? "") ? parseInt(w.color.slice(1), 16) : SCRIPTS[scriptOf(w)].color;

/** Plain letters a script can write: accents dropped, anything else is a gap. */
export const plain = (text) => String(text ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]+/g, " ").trim();
/** The text a circle carries: its inscription, or its name. */
export const inscriptionOf = (w) => plain(w?.inscription) || plain(w?.name) || "ward";

/** Can the person at this screen read it? (Any character they own who knows the tongue.) */
export function canRead(script) {
  const S = SCRIPTS[script]; if (!S) return true;
  const mine = (game.actors?.filter?.(a => a.type === "character" && a.isOwner) ?? []);
  return mine.some(a => {
    if (S.skill) return (a.skills?.[S.skill]?.rank ?? a.system?.skills?.[S.skill]?.rank ?? 0) > 0;
    const known = a.system?.details?.languages?.value ?? a.system?.traits?.languages?.value ?? [];
    return [...known].some(l => S.langs.includes(String(l).toLowerCase()));
  });
}

/* ---------------------------------------------------------------- laying runes around a circle */
/**
 * Where every rune stands: the text is repeated around the circle until it closes, with a gap between words.
 * → { h, r, runes: [{ i: letter, a: angle }] }, starting at the top and running clockwise.
 */
export function layRunes(text, R, unit) {
  const seq = [...`${text}|`].map(ch => ch === " " ? null : ch === "|" ? "sep" : ch.charCodeAt(0) - 97);
  let h = Math.min(unit * 0.72, R * 0.24);
  const r = R - h * 0.86, fit = 2 * Math.PI * r / (h * 0.98);
  const times = Math.max(1, Math.round(fit / seq.length)), n = seq.length * times, step = 2 * Math.PI / n;
  h = Math.min(h, step * r * 1.12);
  const runes = [];
  for (let k = 0; k < n; k++) { const i = seq[k % seq.length]; if (i !== null) runes.push({ i, a: -Math.PI / 2 + (k + 0.5) * step }); }
  return { h, r, runes };
}
/** One rune as PIXI strokes, centred on 0,0. */
export function drawGlyph(g, script, i, h, color, alpha = 1) {
  const S = SCRIPTS[script], strokes = i === "sep" ? [dot(0, 0, 0.09)] : S.glyph(i);
  for (const [k, col, al] of [[2.3, 0x120c08, 0.72 * alpha], [1, color, alpha]]) {      // a dark bed, so it reads on any land
    const w = S.w * h;
    for (const s of strokes) {
      if (s.dot) { g.lineStyle(0).beginFill(col, al).drawCircle(s.dot[0] * h, s.dot[1] * h, s.dot[2] * h * (k > 1 ? 1.5 : 1)).endFill(); continue; }
      if (s.taper) {                                    // a claw mark: thin, thick, thin
        const m = s.p.length - 1, left = [], right = [];
        s.p.forEach(([x, y], j) => {
          const [ax, ay] = s.p[Math.max(0, j - 1)], [bx, by] = s.p[Math.min(m, j + 1)], l = Math.hypot(bx - ax, by - ay) || 1, t = j / m;
          const ww = (S.w * 0.75 * Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.95)) + 0.012) * h + (k > 1 ? S.w * h * 0.45 : 0);
          left.push((x * h) - (by - ay) / l * ww, (y * h) + (bx - ax) / l * ww); right.unshift((x * h) + (by - ay) / l * ww, (y * h) - (bx - ax) / l * ww);
        });
        g.lineStyle(0).beginFill(col, al).drawPolygon([...left, ...right]).endFill(); continue;
      }
      g.lineStyle({ width: w * k, color: col, alpha: al, cap: PIXI.LINE_CAP.ROUND, join: PIXI.LINE_JOIN.ROUND });
      s.p.forEach(([x, y], j) => j ? g.lineTo(x * h, y * h) : g.moveTo(x * h, y * h));
    }
  }
}
/** The circle itself, in the manner of each people. `s` is the thickness everything is measured in. */
export function drawRing(g, script, R, unit, h, color, alpha = 1) {
  const s = Math.min(unit, R * 0.42), inner = R - h * 1.72, TAU = Math.PI * 2;
  const at = (r, a) => [Math.cos(a) * r, Math.sin(a) * r];
  const path = (fn, n, w, al, fill = false) => {
    for (const [k, col, q] of [[1, 0x120c08, 0.68], [0, color, 1]]) {
      g.lineStyle({ width: s * w + (k ? s * 0.095 : 0), color: col, alpha: al * q * alpha, cap: PIXI.LINE_CAP.ROUND, join: PIXI.LINE_JOIN.ROUND });
      for (let i = 0; i <= n; i++) { const [x, y] = fn(i / n); i ? g.lineTo(x, y) : g.moveTo(x, y); }
    }
  };
  const ring = (r, w, al = 0.9) => path(t => at(r, t * TAU), 120, w, al);
  const spokes = (n, fn) => { for (let i = 0; i < n; i++) fn(i / n * TAU, i); };
  const star = (n, skip, r, w, al) => path(t => at(r, -Math.PI / 2 + Math.round(t * n) * skip / n * TAU), n, w, al);
  const count = (every) => Math.max(8, Math.round(TAU * R / (s * every)));
  if (script === "dwarven") {
    ring(R, 0.13); ring(inner, 0.06, 0.75);
    const n = Math.max(8, Math.round(count(2.6) / 4) * 4);
    spokes(n, a => { const d = s * 0.13 / R; path(t => [at(R - s * 0.02, a - d), at(R + s * 0.26, a - d), at(R + s * 0.26, a + d), at(R - s * 0.02, a + d)][Math.round(t * 3)], 3, 0.07, 0.9); });
  } else if (script === "elven") {
    const k = Math.round(count(1.7) / 2) * 2, amp = s * 0.13;
    path(t => at(R + Math.sin(t * TAU * k / 2) * amp, t * TAU), k * 8, 0.10, 1); path(t => at(R - Math.sin(t * TAU * k / 2) * amp, t * TAU), k * 8, 0.07, 0.85);
    ring(inner, 0.035, 0.7);
    spokes(Math.round(k / 2), a => { const L0 = s * 0.42; for (const q of [1, -1]) path(t => { const [x, y] = at(R + amp + t * L0, a + 0.0001); const n = Math.sin(t * Math.PI) * s * 0.11 * q; return [x + -Math.sin(a) * n, y + Math.cos(a) * n]; }, 8, 0.035, 0.8); });
  } else if (script === "draconic") {
    ring(R, 0.10); ring(inner, 0.05, 0.7);
    spokes(count(0.95), (a, i) => { const len = s * (i % 4 === 0 ? 0.62 : 0.30), d = s * 0.17 / R; g.lineStyle({ width: s * 0.04, color: 0x120c08, alpha: 0.5 * alpha }).beginFill(color, 0.92 * alpha).drawPolygon([...at(R, a - d), ...at(R + len, a + d * 1.5), ...at(R, a + d)]).endFill(); });
  } else if (script === "celestial") {
    ring(R, 0.10, 1); ring(R - s * 0.15, 0.04, 0.75); ring(inner, 0.035, 0.7);
    spokes(16, (a, i) => path(t => at(R + s * (0.10 + t * (i % 2 ? 0.28 : 0.68)), a), 1, i % 2 ? 0.035 : 0.055, 0.9));
    spokes(16, (a) => { const [x, y] = at(R + s * 0.2, a + TAU / 32); g.lineStyle(0).beginFill(color, 0.9 * alpha).drawCircle(x, y, s * 0.055).endFill(); });
  } else if (script === "druidic") {
    const wob = (a, q) => Math.sin(a * 5 + q) * 0.05 + Math.sin(a * 11 + q * 2) * 0.03 + Math.sin(a * 23 + q) * 0.015;
    path(t => at(R + wob(t * TAU, 1) * s * 1.6, t * TAU), 160, 0.12, 0.9); path(t => at(R + wob(t * TAU, 4) * s * 2.4, t * TAU), 160, 0.045, 0.75); ring(inner, 0.03, 0.55);
    spokes(count(1.5), (a, i) => { const q = i % 2 ? 1 : -1, [x, y] = at(R, a), dir = a + q * 0.9, l = s * (0.26 + (i * 7 % 5) * 0.05), ex = x + Math.cos(dir) * l, ey = y + Math.sin(dir) * l; path(t => [x + (ex - x) * t, y + (ey - y) * t], 1, 0.045, 0.85); g.lineStyle(0).beginFill(color, 0.85 * alpha).drawEllipse(ex, ey, s * 0.075, s * 0.075).endFill(); });
  } else if (script === "arcane") {
    ring(R, 0.07); ring(R + s * 0.16, 0.03, 0.7); ring(inner, 0.05, 0.85); star(7, 3, inner, 0.03, 0.42);
    spokes(7, a => { const [x, y] = at(R + s * 0.16, a - Math.PI / 2); g.lineStyle({ width: s * 0.045, color, alpha: 0.95 * alpha }).beginFill(0x1a1630, 0.9 * alpha).drawCircle(x, y, s * 0.13).endFill(); });
  } else if (script === "infernal") {
    ring(R, 0.12); ring(inner, 0.05, 0.8); star(5, 2, inner, 0.035, 0.45);
    spokes(count(1.9), a => { const d = s * 0.2 / R; path(t => [at(R + s * 0.05, a - d), at(R + s * 0.44, a + d * 0.9), at(R + s * 0.05, a + d * 0.3)][Math.round(t * 2)], 2, 0.055, 0.9); });
  } else {
    const k = count(1.05);
    path(t => at(R + Math.abs(Math.sin(t * TAU * k / 2)) * s * 0.26, t * TAU), k * 7, 0.07, 0.95); ring(R - s * 0.06, 0.04, 0.7);
    path(t => at(inner + Math.sin(t * TAU * k / 2) * s * 0.06, t * TAU), k * 7, 0.035, 0.7);
  }
}

/* ---------------------------------------------------------------- runes in windows and on paper */
const f = (n) => +n.toFixed(3);
function glyphPaths(script, i, x, y, h) {
  const S = SCRIPTS[script]; let out = "";
  for (const s of i === "sep" ? [dot(0, 0, 0.09)] : S.glyph(i)) {
    if (s.dot) out += `<circle cx="${f(x + s.dot[0] * h)}" cy="${f(y + s.dot[1] * h)}" r="${f(s.dot[2] * h)}" fill="currentColor" stroke="none"/>`;
    else out += `<polyline points="${s.p.map(([a, b]) => `${f(x + a * h)},${f(y + b * h)}`).join(" ")}" stroke-width="${f(S.w * h)}"/>`;
  }
  return out;
}
/** A line of runes as an SVG string (takes the colour of the text around it). */
export function runesSVG(script, text, { h = 24, max = 60 } = {}) {
  const chars = [...plain(text)].slice(0, max), step = h * 0.92, W = Math.max(step, chars.length * step);
  const body = chars.map((c, k) => c === " " ? "" : glyphPaths(script, c.charCodeAt(0) - 97, (k + 0.5) * step, h * 0.6, h)).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(W)} ${f(h * 1.2)}" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}
/** The whole alphabet on a sheet of parchment, to hand to the players. */
export function alphabetSVG(script) {
  const S = SCRIPTS[script], cols = 7, cell = 130, W = cols * cell + 80, H = 4 * 160 + 170;
  let b = `<rect width="${W}" height="${H}" fill="#ead9b0"/><rect x="16" y="16" width="${W - 32}" height="${H - 32}" fill="none" stroke="#7a5a34" stroke-width="3"/><rect x="24" y="24" width="${W - 48}" height="${H - 48}" fill="none" stroke="#7a5a34" stroke-width="1"/>`;
  b += `<text x="${W / 2}" y="86" text-anchor="middle" font-family="Cinzel, Georgia, serif" font-weight="700" font-size="42" fill="#3b2412">${S.label} runes</text>`;
  for (let i = 0; i < 26; i++) {
    const row = Math.floor(i / cols), inRow = row === 3 ? 5 : cols, x = W / 2 + (i % cols - (inRow - 1) / 2) * cell, y = 178 + row * 160;
    b += `<g color="#3b2412" fill="none" stroke="#3b2412" stroke-linecap="round" stroke-linejoin="round">${glyphPaths(script, i, x, y, 76)}</g><text x="${x}" y="${y + 74}" text-anchor="middle" font-family="Georgia, serif" font-size="24" fill="#8a5a2c">${String.fromCharCode(65 + i)}</text>`;
  }
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${b}</svg>`, W, H };
}
/** Save the alphabet as a picture. */
export async function downloadAlphabet(script) {
  const { svg, W, H } = alphabetSVG(script), img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`; await img.decode();
  const c = document.createElement("canvas"); c.width = W * 1.5; c.height = H * 1.5; c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  c.toBlob(b => { const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `${script}-runes.png`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }, "image/png");
}
