/**
 * Reads the colours of a scene's map image and guesses the terrain of every hex it covers.
 * Tuned for Tarlan's painted maps (olive plains, dark tree icons, brown mountains,
 * tan desert, white snow, blue-grey sea). Manual overrides are never touched.
 */
import { HEX_W, hexAt, hexCenter, key, parseKey, neighbors, hexesInRect } from "./hexmath.js";
import { transformFor, presets, profileOf } from "./calibration.js";
import { readWith } from "./mapreader.js";

/** Pixel class ids */
const PLAIN = 0, WATER = 1, FOREST = 2, MOUNTAIN = 3, DESERT = 4, SNOW = 5;

export function classifyPixel(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  if (mn > 195 && (mx - mn) < 30) return SNOW;
  if (b > r + 5 && b >= g - 5) return WATER;
  if (r > 190 && g > 160 && b > 85 && b < 170 && r > g && g > b + 25) return DESERT;
  if ((r - g) > 22 && (g - b) > 15) return MOUNTAIN;
  if (g >= r + 4 && mx < 118) return FOREST;
  return PLAIN;
}

/** Decide a hex's terrain from pixel-class fractions. */
export function decideTerrain(f) {
  if (f.water > 0.6) return "water";
  if (f.snow > 0.35) return "snow";
  if (f.desert > 0.35) return "desert";
  if (f.mountain > 0.22) return "mountain";
  if (f.forest > 0.16) return "forest";
  if (f.mountain > 0.14) return "hills";
  return "plains";
}

export function sceneImageSrc(scene = canvas.scene) {
  return canvas.level?.background?.src ?? scene?.background?.src ?? scene?.img ?? null;
}

async function loadImageData(src) {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = src;
  await img.decode();
  const cv = document.createElement("canvas");
  cv.width = img.naturalWidth; cv.height = img.naturalHeight;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  return { data: ctx.getImageData(0, 0, cv.width, cv.height).data, width: cv.width, height: cv.height };
}

/**
 * Classify every hex whose centre lies inside the current scene.
 * @returns {Promise<{result: Record<string,string>, count: number}>}
 */
export async function classifyScene(scene = canvas.scene) {
  const T = transformFor(scene);
  if (!T) throw new Error("Scene is not calibrated.");
  const src = sceneImageSrc(scene);
  if (!src) throw new Error("This scene has no background image.");
  // a map with a profile was already sorted by kind of land: count those instead of raw colours
  const profile = profileOf(scene), kinds = profile ? await readWith(src, profile, 2048) : null;
  const TO = [PLAIN, WATER, FOREST, MOUNTAIN, DESERT, SNOW, PLAIN];
  const img = kinds ? { data: null, width: kinds.w, height: kinds.h } : await loadImageData(src);
  const s = img.width / T.rect.width; // canvas px -> image px
  const refToImg = img.width / T.cal.refWidth;
  const ignore = (T.cal.ignore ?? []).map(([x0, y0, x1, y1]) => [x0 * refToImg, y0 * refToImg, x1 * refToImg, y1 * refToImg]);
  const inIgnore = (x, y) => ignore.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);

  const radiusImg = (HEX_W / 2 / T.kmPerPx) * s * 0.95;
  const stride = Math.max(1, Math.floor(radiusImg / 12));
  const anchors = presets()?.anchors ?? [];
  const anchorHexes = new Set(anchors.map(a => { const h = hexAt(a.x, a.y); return key(h.col, h.row); }));

  const b = T.worldBounds();
  const result = {};
  let count = 0;
  for (const h of hexesInRect(b.x0, b.y0, b.x1, b.y1)) {
    const wc = hexCenter(h.col, h.row);
    if (!T.containsWorld(wc.x, wc.y)) continue;
    const cc = T.toCanvas(wc.x, wc.y);
    const ix = (cc.x - T.rect.x) * s, iy = (cc.y - T.rect.y) * s;
    if (inIgnore(ix, iy)) continue;
    const counts = [0, 0, 0, 0, 0, 0]; let n = 0;
    const r2 = radiusImg * radiusImg;
    for (let y = Math.max(0, Math.floor(iy - radiusImg)); y <= Math.min(img.height - 1, iy + radiusImg); y += stride) {
      for (let x = Math.max(0, Math.floor(ix - radiusImg)); x <= Math.min(img.width - 1, ix + radiusImg); x += stride) {
        const dx = x - ix, dy = y - iy;
        if (dx * dx + dy * dy > r2 || inIgnore(x, y)) continue;
        if (kinds) { counts[TO[kinds.cls[Math.floor(y) * img.width + Math.floor(x)]]]++; n++; continue; }
        const i = (y * img.width + x) * 4;
        counts[classifyPixel(img.data[i], img.data[i + 1], img.data[i + 2])]++; n++;
      }
    }
    if (n < 10) continue;
    const f = { plain: counts[PLAIN] / n, water: counts[WATER] / n, forest: counts[FOREST] / n,
      mountain: counts[MOUNTAIN] / n, desert: counts[DESERT] / n, snow: counts[SNOW] / n };
    let t = decideTerrain(f);
    const k = key(h.col, h.row);
    // Town icons have red roofs that read as "mountain": keep settlements on open ground.
    if (anchorHexes.has(k) && (t === "hills" || t === "mountain") && f.mountain < 0.45) t = "plains";
    result[k] = t;
    count++;
  }
  // A lone "water" hex surrounded by land is a blue roof or a label, not a lake.
  for (const [k, t] of Object.entries(result)) {
    if (t !== "water") continue;
    const { col, row } = parseKey(k);
    const ns = neighbors(col, row).map(n => result[key(n.col, n.row)]);
    if (ns.every(v => v && v !== "water")) {
      const tally = {};
      for (const v of ns) tally[v] = (tally[v] ?? 0) + 1;
      result[k] = Object.entries(tally).sort((a, b) => b[1] - a[1])[0][0];
    }
  }
  return { result, count };
}
