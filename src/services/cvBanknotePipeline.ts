import { banknotes } from '@/data/cbeDatabase';
import { referenceManifest } from '@/data/referenceManifest';
import { cosineSimilarity, rgbToLab } from './canvasForensics';
import { refineDenominationWithVisualCues } from './denominationCueFusion';
import { classifyBanknoteWithTFJS, type Classification } from './tfjsClassifier';

export interface Point2D {
  x: number;
  y: number;
}

export type QuadCorners = [Point2D, Point2D, Point2D, Point2D]; // TL, TR, BR, BL

export function orderQuadCorners(pts: Point2D[]): QuadCorners {
  if (pts.length < 4) {
    return [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];
  }
  let tl = pts[0]!, br = pts[0]!, tr = pts[0]!, bl = pts[0]!;
  let minSum = Infinity, maxSum = -Infinity, minDiff = Infinity, maxDiff = -Infinity;
  for (const p of pts) {
    const sum = p.x + p.y;
    const diff = p.y - p.x;
    if (sum < minSum) { minSum = sum; tl = p; }
    if (sum > maxSum) { maxSum = sum; br = p; }
    if (diff < minDiff) { minDiff = diff; tr = p; }
    if (diff > maxDiff) { maxDiff = diff; bl = p; }
  }
  return [tl, tr, br, bl];
}

export function fitBanknoteQuad(points: Point2D[], fallbackW: number, fallbackH: number): QuadCorners {
  if (points.length < 8) {
    return [
      { x: 0, y: 0 },
      { x: fallbackW, y: 0 },
      { x: fallbackW, y: fallbackH },
      { x: 0, y: fallbackH },
    ];
  }
  let cx = 0, cy = 0;
  for (const p of points) { cx += p.x; cy += p.y; }
  cx /= points.length;
  cy /= points.length;

  let mu20 = 0, mu02 = 0, mu11 = 0;
  for (const p of points) {
    const dx = p.x - cx, dy = p.y - cy;
    mu20 += dx * dx;
    mu02 += dy * dy;
    mu11 += dx * dy;
  }
  const theta = 0.5 * Math.atan2(2 * mu11, mu20 - mu02);
  const ux = Math.cos(theta), uy = Math.sin(theta);
  const vx = -uy, vy = ux;

  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const p of points) {
    const dx = p.x - cx, dy = p.y - cy;
    const u = dx * ux + dy * uy;
    const v = dx * vx + dy * vy;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  // Ensure major axis corresponds to horizontal width
  const spanU = maxU - minU, spanV = maxV - minV;
  const corners = [
    { x: cx + minU * ux + minV * vx, y: cy + minU * uy + minV * vy },
    { x: cx + maxU * ux + minV * vx, y: cy + maxU * uy + minV * vy },
    { x: cx + maxU * ux + maxV * vx, y: cy + maxU * uy + maxV * vy },
    { x: cx + minU * ux + maxV * vx, y: cy + minU * uy + maxV * vy },
  ];
  const clamped = corners.map((p) => ({
    x: Math.max(0, Math.min(fallbackW, p.x)),
    y: Math.max(0, Math.min(fallbackH, p.y)),
  }));
  const ordered = orderQuadCorners(clamped);
  if (spanV > spanU) {
    // Rotate 90 degrees so longer side is horizontal
    return [ordered[3], ordered[0], ordered[1], ordered[2]];
  }
  return ordered;
}

function solveLinear8x8(A: number[][], b: number[]): number[] | null {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r]![col]!) > Math.abs(M[pivot]![col]!)) pivot = r;
    }
    if (Math.abs(M[pivot]![col]!) < 1e-10) return null;
    [M[col], M[pivot]] = [M[pivot]!, M[col]!];
    const div = M[col]![col]!;
    for (let c = col; c <= n; c++) M[col]![c]! /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r]![col]!;
      for (let c = col; c <= n; c++) M[r]![c]! -= factor * M[col]![c]!;
    }
  }
  return M.map((row) => row[n]!);
}

/**
 * Computes inverse homography mapping destination (u, v) in [0, dstW) x [0, dstH)
 * to source quad corners [TL, TR, BR, BL].
 */
export function computeInverseHomography(
  src: QuadCorners,
  dstW: number,
  dstH: number,
): number[] | null {
  const dst: QuadCorners = [
    { x: 0, y: 0 },
    { x: dstW, y: 0 },
    { x: dstW, y: dstH },
    { x: 0, y: dstH },
  ];
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const u = dst[i]!.x, v = dst[i]!.y;
    const x = src[i]!.x, y = src[i]!.y;
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    b.push(y);
  }
  const h = solveLinear8x8(A, b);
  return h ? [...h, 1] : null;
}

export function warpBanknoteToCanonical(
  source: HTMLCanvasElement,
  corners: QuadCorners,
  dstW = 384,
  dstH = 192,
): HTMLCanvasElement {
  try {
    const sctx = source.getContext('2d');
    if (!sctx || !source.width || !source.height) return source;
    const H = computeInverseHomography(corners, dstW, dstH);
    if (!H) return source;

    const sw = source.width, sh = source.height;
    const sdata = sctx.getImageData(0, 0, sw, sh).data;
    const out = document.createElement('canvas');
    out.width = dstW;
    out.height = dstH;
    const octx = out.getContext('2d');
    if (!octx) return source;
    const dstImg = octx.createImageData(dstW, dstH);
    const dst = dstImg.data;

    for (let v = 0; v < dstH; v++) {
      for (let u = 0; u < dstW; u++) {
        const denom = H[6]! * u + H[7]! * v + H[8]!;
        const sx = (H[0]! * u + H[1]! * v + H[2]!) / (denom || 1);
        const sy = (H[3]! * u + H[4]! * v + H[5]!) / (denom || 1);
        const x0 = Math.max(0, Math.min(sw - 1, Math.floor(sx)));
        const y0 = Math.max(0, Math.min(sh - 1, Math.floor(sy)));
        const x1 = Math.min(sw - 1, x0 + 1);
        const y1 = Math.min(sh - 1, y0 + 1);
        const fx = Math.max(0, Math.min(1, sx - x0));
        const fy = Math.max(0, Math.min(1, sy - y0));

        const i00 = (y0 * sw + x0) * 4;
        const i10 = (y0 * sw + x1) * 4;
        const i01 = (y1 * sw + x0) * 4;
        const i11 = (y1 * sw + x1) * 4;
        const di = (v * dstW + u) * 4;

        for (let c = 0; c < 3; c++) {
          const val =
            (sdata[i00 + c] ?? 0) * (1 - fx) * (1 - fy) +
            (sdata[i10 + c] ?? 0) * fx * (1 - fy) +
            (sdata[i01 + c] ?? 0) * (1 - fx) * fy +
            (sdata[i11 + c] ?? 0) * fx * fy;
          dst[di + c] = Math.round(val);
        }
        dst[di + 3] = 255;
      }
    }
    octx.putImageData(dstImg, 0, 0);
    return out;
  } catch {
    return source;
  }
}

export function extractSalientContourPoints(canvas: HTMLCanvasElement): Point2D[] {
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx || canvas.width < 32 || canvas.height < 32) return [];
    const gw = 128;
    const gh = Math.max(16, Math.round((canvas.height / canvas.width) * gw));
    const tmp = document.createElement('canvas');
    tmp.width = gw;
    tmp.height = gh;
    const tctx = tmp.getContext('2d');
    if (!tctx) return [];
    tctx.drawImage(canvas, 0, 0, gw, gh);
    const { data } = tctx.getImageData(0, 0, gw, gh);

    let br = 0, bg = 0, bb = 0, bn = 0;
    const bx = Math.max(2, Math.floor(gw * 0.03));
    const by = Math.max(2, Math.floor(gh * 0.03));
    const luma = new Float32Array(gw * gh);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const i = (y * gw + x) * 4;
        const r = data[i] ?? 0, g = data[i + 1] ?? 0, b = data[i + 2] ?? 0;
        luma[y * gw + x] = 0.299 * r + 0.587 * g + 0.114 * b;
        if (x < bx || x >= gw - bx || y < by || y >= gh - by) {
          br += r; bg += g; bb += b; bn++;
        }
      }
    }
    if (!bn) return [];
    br /= bn; bg /= bn; bb /= bn;
    const bgLuma = 0.299 * br + 0.587 * bg + 0.114 * bb;

    const pts: Point2D[] = [];
    const scaleX = canvas.width / gw;
    const scaleY = canvas.height / gh;
    for (let y = 1; y < gh - 1; y++) {
      for (let x = 1; x < gw - 1; x++) {
        const idx = y * gw + x;
        const i = idx * 4;
        const dist = Math.hypot((data[i] ?? 0) - br, (data[i + 1] ?? 0) - bg, (data[i + 2] ?? 0) - bb);
        const gx = (luma[idx + 1] ?? 0) - (luma[idx - 1] ?? 0);
        const gy = (luma[idx + gw] ?? 0) - (luma[idx - gw] ?? 0);
        const grad = Math.hypot(gx, gy);
        if (dist > 28 || (bgLuma < 85 && (luma[idx] ?? 0) > 95) || grad > 36) {
          pts.push({ x: x * scaleX, y: y * scaleY });
        }
      }
    }
    return pts;
  } catch {
    return [];
  }
}

export function computeSpatialHogLabDescriptorFromPixels(
  data: Uint8ClampedArray,
  w = 128,
  h = 64,
): number[] {
  const cols = 4, rows = 2;
  const cellW = Math.floor(w / cols);
  const cellH = Math.floor(h / rows);
  const luma = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    luma[i] = 0.299 * (data[p] ?? 0) + 0.587 * (data[p + 1] ?? 0) + 0.114 * (data[p + 2] ?? 0);
  }

  const vec: number[] = [];
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      const hog = Array<number>(6).fill(0);
      let sumL = 0, sumA = 0, sumB = 0, cnt = 0;
      const xStart = cx * cellW, yStart = cy * cellH;
      for (let y = Math.max(1, yStart); y < Math.min(h - 1, yStart + cellH); y++) {
        for (let x = Math.max(1, xStart); x < Math.min(w - 1, xStart + cellW); x++) {
          const idx = y * w + x;
          const p = idx * 4;
          const [L, a, b] = rgbToLab(data[p] ?? 0, data[p + 1] ?? 0, data[p + 2] ?? 0);
          sumL += (L - 50) / 50;
          sumA += a / 128;
          sumB += b / 128;
          cnt++;

          const gx = (luma[idx + 1] ?? 0) - (luma[idx - 1] ?? 0);
          const gy = (luma[idx + w] ?? 0) - (luma[idx - w] ?? 0);
          const mag = Math.hypot(gx, gy);
          let angle = (Math.atan2(gy, gx) * 180) / Math.PI;
          if (angle < 0) angle += 180;
          const bin = Math.min(5, Math.floor((angle / 180) * 6));
          hog[bin] = (hog[bin] ?? 0) + mag;
        }
      }
      const n = Math.max(1, cnt);
      vec.push(sumL / n, sumA / n, sumB / n);
      const hogNorm = Math.hypot(...hog) || 1;
      for (const hVal of hog) vec.push(hVal / hogNorm);
    }
  }

  const totalNorm = Math.hypot(...vec) || 1;
  return vec.map((v) => v / totalNorm);
}

export function computeSpatialHogLabDescriptor(canvas: HTMLCanvasElement): number[] {
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx || !canvas.width || !canvas.height) return [];
    const w = 128, h = 64;
    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    const tctx = tmp.getContext('2d');
    if (!tctx) return [];
    tctx.drawImage(canvas, 0, 0, w, h);
    const { data } = tctx.getImageData(0, 0, w, h);
    return computeSpatialHogLabDescriptorFromPixels(data, w, h);
  } catch {
    return [];
  }
}

interface SpatialRefEntry {
  id: string;
  side: 'front' | 'back' | 'sample';
  descriptor: number[];
}

let spatialRefsPromise: Promise<SpatialRefEntry[]> | undefined;

async function getSpatialReferenceDescriptors(): Promise<SpatialRefEntry[]> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return [];
  try {
    if (!document.createElement('canvas').getContext('2d')) return [];
  } catch {
    return [];
  }
  spatialRefsPromise ??= (async () => {
    const entries = await Promise.all(
      referenceManifest.map(async (item): Promise<SpatialRefEntry | null> => {
        try {
          const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.crossOrigin = 'anonymous';
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('load failed'));
            el.src = item.url;
          });
          const c = document.createElement('canvas');
          c.width = 128;
          c.height = 64;
          const ctx = c.getContext('2d');
          if (!ctx) return null;
          ctx.drawImage(img, 0, 0, 128, 64);
          return {
            id: item.id,
            side: item.side,
            descriptor: computeSpatialHogLabDescriptor(c),
          };
        } catch {
          return null;
        }
      }),
    );
    return entries.filter((x): x is SpatialRefEntry => x !== null && x.descriptor.length > 0);
  })();
  const res = (await spatialRefsPromise) ?? [];
  if (!res.length) spatialRefsPromise = undefined;
  return res;
}

function rotate180Canvas(source: HTMLCanvasElement): HTMLCanvasElement {
  try {
    const out = document.createElement('canvas');
    out.width = source.width;
    out.height = source.height;
    const ctx = out.getContext('2d');
    if (!ctx) return source;
    ctx.translate(out.width, out.height);
    ctx.rotate(Math.PI);
    ctx.drawImage(source, 0, 0);
    return out;
  } catch {
    return source;
  }
}

export async function classifyCanonicalBanknote(
  canvas: HTMLCanvasElement,
  options?: { lightingMode?: 'standard' | 'transmitted' | 'uv'; persistedId?: string | null; skipOcr?: boolean },
): Promise<{ classification: Classification; canonicalCanvas: HTMLCanvasElement }> {
  const frameAr = canvas.width / Math.max(1, canvas.height);
  const contourPts = frameAr >= 1.55 && frameAr <= 3.1 ? [] : extractSalientContourPoints(canvas);
  const canonical =
    contourPts.length >= 16
      ? warpBanknoteToCanonical(canvas, fitBanknoteQuad(contourPts, canvas.width, canvas.height), 384, 192)
      : canvas;

  const [cls0, cls180, refs] = await Promise.all([
    classifyBanknoteWithTFJS(canonical, options),
    classifyBanknoteWithTFJS(rotate180Canvas(canonical), options),
    getSpatialReferenceDescriptors(),
  ]);
  const bestTfjs = cls180.confidence > cls0.confidence ? cls180 : cls0;

  // Spatial HOG + CIELAB reference matching with temperature-scaled softmax
  let fused = bestTfjs;
  if (refs.length > 0 && bestTfjs.source === 'model') {
    const desc0 = computeSpatialHogLabDescriptor(canonical);
    const desc180 = computeSpatialHogLabDescriptor(rotate180Canvas(canonical));
    const hogMaxById = new Map<string, number>();
    for (const r of refs) {
      const s = Math.max(cosineSimilarity(desc0, r.descriptor), cosineSimilarity(desc180, r.descriptor));
      const prev = hogMaxById.get(r.id) ?? 0;
      if (s > prev) hogMaxById.set(r.id, s);
    }
    const expHog = new Map<string, number>();
    let expSum = 0;
    for (const b of banknotes) {
      const e = Math.exp((hogMaxById.get(b.id) ?? 0) * 18);
      expHog.set(b.id, e);
      expSum += e;
    }
    const merged = banknotes
      .map((b) => {
        const tfScore = bestTfjs.probabilities.find((p) => p.id === b.id)?.score ?? 0;
        const hogProb = expSum ? (expHog.get(b.id) ?? 0) / expSum : 0;
        return { id: b.id, score: 0.72 * tfScore + 0.28 * hogProb };
      })
      .sort((a, b) => b.score - a.score);
    const sum = merged.reduce((a, b) => a + b.score, 0) || 1;
    const probs = merged.map((m) => ({ id: m.id, score: m.score / sum }));
    const top = probs[0]!;
    fused = {
      ...bestTfjs,
      id: top.id,
      confidence: Math.min(0.99, top.score),
      probabilities: probs,
      note: `${bestTfjs.note} • مطابقة HOG/CIELAB المرجعية`.trim(),
    };
  }

  const finalCls =
    options?.lightingMode === 'transmitted' && options?.persistedId
      ? fused
      : await refineDenominationWithVisualCues(canonical, fused, {
          skipOcr: Boolean(options?.skipOcr),
        });

  return { classification: finalCls, canonicalCanvas: canonical };
}
