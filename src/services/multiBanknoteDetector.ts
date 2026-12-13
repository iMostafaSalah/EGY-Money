import { banknotes } from '@/data/cbeDatabase';
import {
  computeBestPrototypeSimilarity,
  extractSpatialDescriptorFromCanvas,
  fuseTfjsWithGenuineKnn,
} from './genuineKnnMatcher';
import { extractDenominationTextWithOcr, extractSerialPrefixWithOcr } from './serialOcr';
import { classifyBanknoteWithTFJS, type Classification } from './tfjsClassifier';
import {
  detectBanknotesWithYolo,
  pickBestYoloDetection,
  yoloDetectionToClassification,
  type YoloDetection,
  type YoloDetectionResult,
} from './yoloOnnxDetector';

export interface BoundingBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DetectedNoteItem {
  id: string;
  value: number;
  substrate: string;
  confidence: number;
  source: 'model' | 'heuristic';
  engine: 'yolo' | 'tfjs';
  modelError?: string;
  cropUrl?: string;
  box: BoundingBox;
  top3: { id: string; value: number; substrate: string; score: number }[];
}

export interface MultiBanknoteDetectionResult {
  notes: DetectedNoteItem[];
  totalEgp: number;
  isMultiNote: boolean;
  /**
   * YOLO detector outcome for this frame. `hit` means the ONNX model accepted
   * at least one note; `miss` means it ran but returned nothing above the
   * acceptance gate (the legacy heuristic guess below is advisory only);
   * `unavailable` means the ONNX runtime failed to load.
   */
  yoloStatus?: 'hit' | 'miss' | 'unavailable';
  /** Highest YOLO class score seen when the model ran, even below the gate. */
  yoloMaxConfidence?: number;
  yoloError?: string;
}

export function sumDetectedBanknotes(notes: { value: number }[]): number {
  return notes.reduce((sum, n) => sum + (Number.isFinite(n.value) ? n.value : 0), 0);
}

export function formatDetectedNotesAnnouncement(
  notes: { value: number; substrate: string }[],
): string {
  if (!notes.length) return '';
  const total = sumDetectedBanknotes(notes);
  const labels = notes.map((n) => `${n.value} جنيه (${n.substrate})`);
  if (notes.length === 2) {
    return `تم التعرف على عملتين، وهما: ${labels[0]} و ${labels[1]} — الإجمالي: ${total} جنيه`;
  }
  if (notes.length >= 3) {
    return `تم التعرف على ${notes.length} عملات، وهي: ${labels.join('، و ')} — الإجمالي: ${total} جنيه`;
  }
  return `${notes[0]!.value} جنيه مصري — ${notes[0]!.substrate}`;
}

export function padBoundingBox(box: BoundingBox, padFraction = 0.1): BoundingBox {
  const px = box.w * padFraction;
  const py = box.h * padFraction;
  const x = Math.max(0, box.x - px);
  const y = Math.max(0, box.y - py);
  const x2 = Math.min(1, box.x + box.w + px);
  const y2 = Math.min(1, box.y + box.h + py);
  return {
    x,
    y,
    w: Math.max(0.02, x2 - x),
    h: Math.max(0.02, y2 - y),
  };
}

export function boxIoU(a: BoundingBox, b: BoundingBox): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (!inter) return 0;
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

export function suppressOverlappingBoxes<T extends { box: BoundingBox; confidence: number }>(
  items: T[],
  iouThreshold = 0.3,
): T[] {
  const sorted = [...items].sort((a, b) => b.confidence - a.confidence);
  const kept: T[] = [];
  for (const item of sorted) {
    if (kept.every((k) => boxIoU(k.box, item.box) <= iouThreshold)) {
      kept.push(item);
    }
  }
  return kept;
}

export function detectSeparatedForegroundComponents(canvas: HTMLCanvasElement): BoundingBox[] {
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx || canvas.width < 32 || canvas.height < 32) return [];
    const gw = Math.min(160, canvas.width);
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
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        if (x < bx || x >= gw - bx || y < by || y >= gh - by) {
          const i = (y * gw + x) * 4;
          br += data[i] ?? 0;
          bg += data[i + 1] ?? 0;
          bb += data[i + 2] ?? 0;
          bn++;
        }
      }
    }
    if (!bn) return [];
    br /= bn;
    bg /= bn;
    bb /= bn;

    const fg = new Uint8Array(gw * gh);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const i = (y * gw + x) * 4;
        const dist = Math.hypot((data[i] ?? 0) - br, (data[i + 1] ?? 0) - bg, (data[i + 2] ?? 0) - bb);
        if (dist > 32) fg[y * gw + x] = 1;
      }
    }

    const visited = new Uint8Array(gw * gh);
    const boxes: BoundingBox[] = [];
    const total = gw * gh;

    for (let start = 0; start < total; start++) {
      if (!fg[start] || visited[start]) continue;
      const queue = [start];
      visited[start] = 1;
      let minX = gw, maxX = 0, minY = gh, maxY = 0, count = 0;
      for (let q = 0; q < queue.length; q++) {
        const idx = queue[q]!;
        const x = idx % gw;
        const y = (idx - x) / gw;
        count++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        const neighbors = [
          x > 0 ? idx - 1 : -1,
          x + 1 < gw ? idx + 1 : -1,
          y > 0 ? idx - gw : -1,
          y + 1 < gh ? idx + gw : -1,
        ];
        for (const nb of neighbors) {
          if (nb >= 0 && fg[nb] && !visited[nb]) {
            visited[nb] = 1;
            queue.push(nb);
          }
        }
      }
      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const areaFrac = count / total;
      if (areaFrac >= 0.06 && areaFrac <= 0.88) {
        boxes.push({
          x: minX / gw,
          y: minY / gh,
          w: bw / gw,
          h: bh / gh,
        });
      }
    }

    return boxes;
  } catch {
    return [];
  }
}

function cropBoxToCanvas(source: HTMLCanvasElement, box: BoundingBox): HTMLCanvasElement {
  try {
    const out = document.createElement('canvas');
    const sx = Math.max(0, Math.floor(source.width * box.x));
    const sy = Math.max(0, Math.floor(source.height * box.y));
    const sw = Math.max(16, Math.min(source.width - sx, Math.floor(source.width * box.w)));
    const sh = Math.max(16, Math.min(source.height - sy, Math.floor(source.height * box.h)));
    out.width = sw;
    out.height = sh;
    const ctx = out.getContext('2d');
    if (ctx) ctx.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
    return out;
  } catch {
    return source;
  }
}

function estimateBorderColor(
  data: Uint8ClampedArray,
  gw: number,
  gh: number,
): [number, number, number] {
  let br = 0;
  let bg = 0;
  let bb = 0;
  let bn = 0;
  const bx = Math.max(2, Math.floor(gw * 0.04));
  const by = Math.max(2, Math.floor(gh * 0.04));
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      if (x < bx || x >= gw - bx || y < by || y >= gh - by) {
        const i = (y * gw + x) * 4;
        br += data[i] ?? 0;
        bg += data[i + 1] ?? 0;
        bb += data[i + 2] ?? 0;
        bn++;
      }
    }
  }
  if (!bn) return [0, 0, 0];
  return [br / bn, bg / bn, bb / bn];
}

function buildForegroundMask(
  data: Uint8ClampedArray,
  gw: number,
  gh: number,
): { fg: Uint8Array; br: number; bg: number; bb: number; count: number } {
  const [br, bg, bb] = estimateBorderColor(data, gw, gh);
  const fg = new Uint8Array(gw * gh);
  let count = 0;

  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const i = (y * gw + x) * 4;
      const r = data[i] ?? 0;
      const g = data[i + 1] ?? 0;
      const b = data[i + 2] ?? 0;
      const dist = Math.hypot(r - br, g - bg, b - bb);

      let grad = 0;
      if (x > 0 && x + 1 < gw && y > 0 && y + 1 < gh) {
        const lL = ((data[(y * gw + (x - 1)) * 4] ?? 0) + (data[(y * gw + (x - 1)) * 4 + 1] ?? 0) + (data[(y * gw + (x - 1)) * 4 + 2] ?? 0)) / 3;
        const lR = ((data[(y * gw + (x + 1)) * 4] ?? 0) + (data[(y * gw + (x + 1)) * 4 + 1] ?? 0) + (data[(y * gw + (x + 1)) * 4 + 2] ?? 0)) / 3;
        const lU = ((data[((y - 1) * gw + x) * 4] ?? 0) + (data[((y - 1) * gw + x) * 4 + 1] ?? 0) + (data[((y - 1) * gw + x) * 4 + 2] ?? 0)) / 3;
        const lD = ((data[((y + 1) * gw + x) * 4] ?? 0) + (data[((y + 1) * gw + x) * 4 + 1] ?? 0) + (data[((y + 1) * gw + x) * 4 + 2] ?? 0)) / 3;
        grad = Math.abs(lR - lL) + Math.abs(lD - lU);
      }

      if (dist > 28 || grad > 42) {
        fg[y * gw + x] = 1;
        count++;
      }
    }
  }

  return { fg, br, bg, bb, count };
}

export function tightenCropToBanknoteInterior(crop: HTMLCanvasElement): HTMLCanvasElement {
  try {
    const ctx = crop.getContext('2d');
    if (!ctx || crop.width < 24 || crop.height < 24) return crop;

    const gw = Math.min(128, crop.width);
    const gh = Math.max(16, Math.round((crop.height / crop.width) * gw));
    const tmp = document.createElement('canvas');
    tmp.width = gw;
    tmp.height = gh;
    const tctx = tmp.getContext('2d');
    if (!tctx) return crop;
    tctx.drawImage(crop, 0, 0, gw, gh);
    const { data } = tctx.getImageData(0, 0, gw, gh);
    const { fg, count } = buildForegroundMask(data, gw, gh);

    if (count < gw * gh * 0.08) return crop;

    let minX = gw;
    let maxX = 0;
    let minY = gh;
    let maxY = 0;
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        if (fg[y * gw + x]) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    const bw = (maxX - minX + 1) / gw;
    const bh = (maxY - minY + 1) / gh;
    if (bw < 0.25 || bh < 0.25 || (bw > 0.94 && bh > 0.94)) {
      return crop;
    }

    return cropBoxToCanvas(
      crop,
      padBoundingBox({ x: minX / gw, y: minY / gh, w: bw, h: bh }, 0.02),
    );
  } catch {
    return crop;
  }
}

export function computePcaAngleDegrees(canvas: HTMLCanvasElement): number {
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx || canvas.width < 16 || canvas.height < 16) return 0;

    const gw = Math.min(128, canvas.width);
    const gh = Math.max(16, Math.round((canvas.height / canvas.width) * gw));
    const tmp = document.createElement('canvas');
    tmp.width = gw;
    tmp.height = gh;
    const tctx = tmp.getContext('2d');
    if (!tctx) return 0;
    tctx.drawImage(canvas, 0, 0, gw, gh);
    const { data } = tctx.getImageData(0, 0, gw, gh);
    const { fg, count } = buildForegroundMask(data, gw, gh);
    if (count < 16) return 0;

    let sumX = 0;
    let sumY = 0;
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        if (fg[y * gw + x]) {
          sumX += x;
          sumY += y;
        }
      }
    }
    const cx = sumX / count;
    const cy = sumY / count;

    let mu20 = 0;
    let mu02 = 0;
    let mu11 = 0;
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        if (fg[y * gw + x]) {
          const dx = x - cx;
          const dy = y - cy;
          mu20 += dx * dx;
          mu02 += dy * dy;
          mu11 += dx * dy;
        }
      }
    }

    if (Math.hypot(mu20 - mu02, 2 * mu11) < 1e-3) return 0;
    const angleRad = 0.5 * Math.atan2(2 * mu11, mu20 - mu02);
    return (angleRad * 180) / Math.PI;
  } catch {
    return 0;
  }
}

function rgbToLabTriplet(r255: number, g255: number, b255: number): [number, number, number] {
  const toLin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const lr = toLin(r255);
  const lg = toLin(g255);
  const lb = toLin(b255);
  const x = (lr * 0.4124 + lg * 0.3576 + lb * 0.1805) / 0.95047;
  const y = (lr * 0.2126 + lg * 0.7152 + lb * 0.0722) / 1.0;
  const z = (lr * 0.0193 + lg * 0.1192 + lb * 0.9505) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16.0 / 116.0);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export interface SceneBackgroundModel {
  clusters: [number, number, number][];
}

export function buildSceneBackgroundModel(fullCanvas: HTMLCanvasElement): SceneBackgroundModel {
  try {
    const ctx = fullCanvas.getContext('2d');
    if (!ctx || fullCanvas.width < 16 || fullCanvas.height < 16) {
      return { clusters: [] };
    }

    const gw = Math.min(96, fullCanvas.width);
    const gh = Math.max(16, Math.round((fullCanvas.height / fullCanvas.width) * gw));
    const tmp = document.createElement('canvas');
    tmp.width = gw;
    tmp.height = gh;
    const tctx = tmp.getContext('2d');
    if (!tctx) return { clusters: [] };
    tctx.drawImage(fullCanvas, 0, 0, gw, gh);
    const { data } = tctx.getImageData(0, 0, gw, gh);

    const samples: [number, number, number][] = [];
    const bx = Math.max(1, Math.floor(gw * 0.05));
    const by = Math.max(1, Math.floor(gh * 0.05));
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        if (x < bx || x >= gw - bx || y < by || y >= gh - by) {
          if ((x + y) % 2 === 0 && samples.length < 160) {
            const i = (y * gw + x) * 4;
            samples.push(rgbToLabTriplet(data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0));
          }
        }
      }
    }
    if (!samples.length) return { clusters: [] };

    // Fast greedy farthest-point initialization for up to 4 quantized LAB clusters
    const clusters: [number, number, number][] = [samples[0]!];
    while (clusters.length < 4 && clusters.length < samples.length) {
      let bestIdx = -1;
      let bestDist = -1;
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i]!;
        let minD = Infinity;
        for (const c of clusters) {
          const d = Math.hypot(s[0] - c[0], s[1] - c[1], s[2] - c[2]);
          if (d < minD) minD = d;
        }
        if (minD > bestDist) {
          bestDist = minD;
          bestIdx = i;
        }
      }
      if (bestIdx < 0 || bestDist < 8) break;
      clusters.push(samples[bestIdx]!);
    }

    // 2 k-means refinement iterations
    for (let iter = 0; iter < 2; iter++) {
      const sums = clusters.map(() => [0, 0, 0, 0]);
      for (const s of samples) {
        let bestC = 0;
        let minD = Infinity;
        for (let c = 0; c < clusters.length; c++) {
          const cl = clusters[c]!;
          const d = Math.hypot(s[0] - cl[0], s[1] - cl[1], s[2] - cl[2]);
          if (d < minD) {
            minD = d;
            bestC = c;
          }
        }
        const acc = sums[bestC]!;
        acc[0] = (acc[0] ?? 0) + s[0];
        acc[1] = (acc[1] ?? 0) + s[1];
        acc[2] = (acc[2] ?? 0) + s[2];
        acc[3] = (acc[3] ?? 0) + 1;
      }
      for (let c = 0; c < clusters.length; c++) {
        const acc = sums[c]!;
        if (acc[3]! > 0) {
          clusters[c] = [acc[0]! / acc[3]!, acc[1]! / acc[3]!, acc[2]! / acc[3]!];
        }
      }
    }

    return { clusters };
  } catch {
    return { clusters: [] };
  }
}

export function computeCropTextureEnergy(crop: HTMLCanvasElement): {
  edgeDensity: number;
  colorVariance: number;
  score: number;
} {
  try {
    const ctx = crop.getContext('2d');
    if (!ctx || crop.width < 16 || crop.height < 16) {
      return { edgeDensity: 0.1, colorVariance: 0.02, score: 0.002 };
    }
    const gw = 48;
    const gh = 24;
    const tmp = document.createElement('canvas');
    tmp.width = gw;
    tmp.height = gh;
    const tctx = tmp.getContext('2d');
    if (!tctx) return { edgeDensity: 0.1, colorVariance: 0.02, score: 0.002 };
    tctx.drawImage(crop, 0, 0, gw, gh);
    const { data } = tctx.getImageData(0, 0, gw, gh);

    const total = gw * gh;
    const lum = new Float32Array(total);
    let sumR = 0, sumG = 0, sumB = 0;
    for (let i = 0; i < total; i++) {
      const p = i * 4;
      const r = (data[p] ?? 0) / 255;
      const g = (data[p + 1] ?? 0) / 255;
      const b = (data[p + 2] ?? 0) / 255;
      lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
      sumR += r;
      sumG += g;
      sumB += b;
    }
    const mR = sumR / total;
    const mG = sumG / total;
    const mB = sumB / total;

    let varSum = 0;
    for (let i = 0; i < total; i++) {
      const p = i * 4;
      const dr = (data[p] ?? 0) / 255 - mR;
      const dg = (data[p + 1] ?? 0) / 255 - mG;
      const db = (data[p + 2] ?? 0) / 255 - mB;
      varSum += (dr * dr + dg * dg + db * db) / 3;
    }

    let edgeSum = 0;
    let edgeCount = 0;
    for (let y = 1; y < gh - 1; y++) {
      for (let x = 1; x < gw - 1; x++) {
        const idx = y * gw + x;
        const gx = Math.abs((lum[idx + 1] ?? 0) - (lum[idx - 1] ?? 0));
        const gy = Math.abs((lum[idx + gw] ?? 0) - (lum[idx - gw] ?? 0));
        edgeSum += gx + gy;
        edgeCount++;
      }
    }

    const edgeDensity = edgeCount ? edgeSum / edgeCount : 0;
    const colorVariance = varSum / total;
    return {
      edgeDensity,
      colorVariance,
      score: edgeDensity * colorVariance,
    };
  } catch {
    return { edgeDensity: 0.1, colorVariance: 0.02, score: 0.002 };
  }
}

export function eraseBackgroundToWhite(
  crop: HTMLCanvasElement,
  sceneBgModel?: SceneBackgroundModel,
): {
  canvas: HTMLCanvasElement;
  foregroundCoverage: number;
  bypassed?: boolean;
} {
  try {
    const ctx = crop.getContext('2d');
    if (!ctx || crop.width < 16 || crop.height < 16) {
      return { canvas: crop, foregroundCoverage: 1 };
    }

    const gw = Math.min(96, crop.width);
    const gh = Math.max(16, Math.round((crop.height / crop.width) * gw));
    const tmp = document.createElement('canvas');
    tmp.width = gw;
    tmp.height = gh;
    const tctx = tmp.getContext('2d');
    if (!tctx) return { canvas: crop, foregroundCoverage: 1 };
    tctx.drawImage(crop, 0, 0, gw, gh);
    const { data } = tctx.getImageData(0, 0, gw, gh);

    const borderLabs =
      sceneBgModel && sceneBgModel.clusters.length > 0
        ? sceneBgModel.clusters
        : buildSceneBackgroundModel(crop).clusters;

    const total = gw * gh;
    const rawMask = new Uint8Array(total);
    let rawFgCount = 0;
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const i = (y * gw + x) * 4;
        const r = data[i] ?? 0;
        const g = data[i + 1] ?? 0;
        const b = data[i + 2] ?? 0;
        const [pL, pA, pB] = rgbToLabTriplet(r, g, b);

        let minDeltaE = Infinity;
        for (const [bL, bA, bB] of borderLabs) {
          const dE = Math.hypot(pL - bL, pA - bA, pB - bB);
          if (dE < minDeltaE) minDeltaE = dE;
        }

        let grad = 0;
        if (x > 0 && x + 1 < gw && y > 0 && y + 1 < gh) {
          const lL = (data[(y * gw + (x - 1)) * 4] ?? 0) * 0.3 + (data[(y * gw + (x - 1)) * 4 + 1] ?? 0) * 0.59 + (data[(y * gw + (x - 1)) * 4 + 2] ?? 0) * 0.11;
          const lR = (data[(y * gw + (x + 1)) * 4] ?? 0) * 0.3 + (data[(y * gw + (x + 1)) * 4 + 1] ?? 0) * 0.59 + (data[(y * gw + (x + 1)) * 4 + 2] ?? 0) * 0.11;
          const lU = (data[((y - 1) * gw + x) * 4] ?? 0) * 0.3 + (data[((y - 1) * gw + x) * 4 + 1] ?? 0) * 0.59 + (data[((y - 1) * gw + x) * 4 + 2] ?? 0) * 0.11;
          const lD = (data[((y + 1) * gw + x) * 4] ?? 0) * 0.3 + (data[((y + 1) * gw + x) * 4 + 1] ?? 0) * 0.59 + (data[((y + 1) * gw + x) * 4 + 2] ?? 0) * 0.11;
          grad = Math.abs(lR - lL) + Math.abs(lD - lU);
        }

        if (minDeltaE > 16 || grad > 36) {
          rawMask[y * gw + x] = 1;
          rawFgCount++;
        }
      }
    }

    // Bypass rule: if crop is already > 80% textured banknote interior, skip erasure
    const rawCoverage = rawFgCount / total;
    if (rawCoverage > 0.8) {
      return { canvas: crop, foregroundCoverage: rawCoverage, bypassed: true };
    }

    // 3x3 morphological dilation to bridge fine engraving lines
    const dilated = new Uint8Array(total);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        let hit = 0;
        for (let dy = -1; dy <= 1 && !hit; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= gh) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx >= 0 && nx < gw && rawMask[ny * gw + nx]) {
              hit = 1;
              break;
            }
          }
        }
        dilated[y * gw + x] = hit;
      }
    }

    // Morphological hole-fill: flood-fill background from image edges
    const bgVisited = new Uint8Array(total);
    const queue: number[] = [];
    for (let x = 0; x < gw; x++) {
      if (!dilated[x]) {
        bgVisited[x] = 1;
        queue.push(x);
      }
      const bot = (gh - 1) * gw + x;
      if (!dilated[bot] && !bgVisited[bot]) {
        bgVisited[bot] = 1;
        queue.push(bot);
      }
    }
    for (let y = 1; y < gh - 1; y++) {
      const left = y * gw;
      if (!dilated[left] && !bgVisited[left]) {
        bgVisited[left] = 1;
        queue.push(left);
      }
      const right = y * gw + (gw - 1);
      if (!dilated[right] && !bgVisited[right]) {
        bgVisited[right] = 1;
        queue.push(right);
      }
    }

    for (let q = 0; q < queue.length; q++) {
      const idx = queue[q]!;
      const x = idx % gw;
      const y = (idx - x) / gw;
      const neighbors = [
        x > 0 ? idx - 1 : -1,
        x + 1 < gw ? idx + 1 : -1,
        y > 0 ? idx - gw : -1,
        y + 1 < gh ? idx + gw : -1,
      ];
      for (const nb of neighbors) {
        if (nb >= 0 && !dilated[nb] && !bgVisited[nb]) {
          bgVisited[nb] = 1;
          queue.push(nb);
        }
      }
    }

    let fgCount = 0;
    const filledMask = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      if (!bgVisited[i]) {
        filledMask[i] = 1;
        fgCount++;
      }
    }
    const foregroundCoverage = fgCount / total;

    // Apply filled mask to full-resolution crop canvas, replacing background with #FFFFFF
    const out = document.createElement('canvas');
    out.width = crop.width;
    out.height = crop.height;
    const octx = out.getContext('2d');
    if (!octx) return { canvas: crop, foregroundCoverage };
    const fullImg = ctx.getImageData(0, 0, crop.width, crop.height);
    const outData = fullImg.data;
    for (let y = 0; y < crop.height; y++) {
      const my = Math.min(gh - 1, Math.floor((y / crop.height) * gh));
      for (let x = 0; x < crop.width; x++) {
        const mx = Math.min(gw - 1, Math.floor((x / crop.width) * gw));
        if (!filledMask[my * gw + mx]) {
          const p = (y * crop.width + x) * 4;
          outData[p] = 255;
          outData[p + 1] = 255;
          outData[p + 2] = 255;
          outData[p + 3] = 255;
        }
      }
    }
    octx.putImageData(fullImg, 0, 0);
    return { canvas: out, foregroundCoverage };
  } catch {
    return { canvas: crop, foregroundCoverage: 1 };
  }
}

export function deskewCanvasByAngle(
  source: HTMLCanvasElement,
  angleDeg: number,
): HTMLCanvasElement {
  try {
    const normalized = ((angleDeg % 360) + 360) % 360;
    if (normalized < 1.5 || normalized > 358.5) return source;

    const rad = (angleDeg * Math.PI) / 180;
    const cos = Math.abs(Math.cos(rad));
    const sin = Math.abs(Math.sin(rad));
    const nw = Math.max(16, Math.round(source.width * cos + source.height * sin));
    const nh = Math.max(16, Math.round(source.width * sin + source.height * cos));

    const rot = document.createElement('canvas');
    rot.width = nw;
    rot.height = nh;
    const rctx = rot.getContext('2d');
    if (!rctx) return source;

    rctx.fillStyle = '#FFFFFF';
    rctx.fillRect(0, 0, nw, nh);

    rctx.translate(nw / 2, nh / 2);
    rctx.rotate(rad);
    rctx.drawImage(source, -source.width / 2, -source.height / 2);

    return tightenCropToBanknoteInterior(rot);
  } catch {
    return source;
  }
}

export function parseDenominationValueFromOcrText(text: string): number | null {
  if (!text) return null;
  const normalized = text
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

  const counts = new Map<number, number>();
  const matches = normalized.match(/(?<!\d)(200|100|50|20|10|5)(?!\d)/g) ?? [];
  for (const m of matches) {
    const val = Number(m);
    counts.set(val, (counts.get(val) ?? 0) + 1);
  }

  const upper = normalized.toUpperCase();
  const keywordRules: [RegExp, number, number][] = [
    [/TWO\s+HUNDRED|مائتا[ن]?|مئتا[ن]?/g, 200, 2],
    [/ONE\s+HUNDRED|(?<!TWO\s)HUNDRED|مائة|مئة/g, 100, 2],
    [/FIFTY|خمسون|خمسين/g, 50, 2],
    [/TWENTY|عشرون|عشرين/g, 20, 2],
    [/\bTEN\b|عشرة/g, 10, 2],
    [/\bFIVE\b|خمسة/g, 5, 2],
  ];
  for (const [regex, val, weight] of keywordRules) {
    const hits = upper.match(regex);
    if (hits?.length) {
      counts.set(val, (counts.get(val) ?? 0) + hits.length * weight);
    }
  }

  if (!counts.size) return null;

  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  if (sorted.length >= 2 && sorted[0]![1] === sorted[1]![1]) {
    return null;
  }
  return sorted[0]![0];
}

async function reinforceClassificationWithOcr(
  classification: Classification,
  canvas: HTMLCanvasElement,
): Promise<Classification> {
  try {
    const ocrResult = await Promise.race([
      extractDenominationTextWithOcr(canvas),
      new Promise<{ rawText: string; prefix: string }>((resolve) =>
        setTimeout(() => resolve({ rawText: '', prefix: '' }), 2500),
      ),
    ]);

    let ocrValue = parseDenominationValueFromOcrText(ocrResult.rawText);
    if (!ocrValue) {
      const serialOcr = await Promise.race([
        extractSerialPrefixWithOcr(canvas, classification.id),
        new Promise<{ rawText: string }>((resolve) =>
          setTimeout(() => resolve({ rawText: '' }), 1500),
        ),
      ]);
      ocrValue = parseDenominationValueFromOcrText(serialOcr.rawText);
    }
    if (!ocrValue) return classification;

    const currentNote = banknotes.find((b) => b.id === classification.id);
    if (currentNote?.value === ocrValue) {
      const boosted = Math.min(0.99, classification.confidence + 0.12);
      return {
        ...classification,
        confidence: boosted,
        probabilities: classification.probabilities.map((p, idx) =>
          idx === 0 ? { ...p, score: Math.max(p.score, boosted) } : p,
        ),
      };
    }

    const matchingFromProbs = classification.probabilities.filter(
      (p) => banknotes.find((b) => b.id === p.id)?.value === ocrValue,
    );
    const inTop3 = classification.probabilities
      .slice(0, 3)
      .some((p) => banknotes.find((b) => b.id === p.id)?.value === ocrValue);

    if (classification.confidence < 0.72 || inTop3) {
      const bestMatch = matchingFromProbs[0];
      const fallbackNote = banknotes.find((b) => b.value === ocrValue);
      const targetId = bestMatch?.id ?? fallbackNote?.id;
      if (!targetId) return classification;

      const updatedConfidence = Math.max(
        0.68,
        Math.min(0.94, (bestMatch?.score ?? 0.4) + 0.28),
      );
      const rest = classification.probabilities.filter((p) => p.id !== targetId);
      return {
        ...classification,
        id: targetId,
        confidence: updatedConfidence,
        probabilities: [{ id: targetId, score: updatedConfidence }, ...rest],
      };
    }

    return classification;
  } catch {
    return classification;
  }
}

export function suppressClassAwareOverlappingBoxes<
  T extends { id: string; box: BoundingBox; confidence: number },
>(items: T[], crossClassIouThreshold = 0.25, sameClassIouThreshold = 0.4): T[] {
  const sorted = [...items].sort((a, b) => b.confidence - a.confidence);
  const kept: T[] = [];
  for (const item of sorted) {
    const overlapsExisting = kept.some((k) => {
      const iou = boxIoU(k.box, item.box);
      if (k.id === item.id) return iou > sameClassIouThreshold;
      return iou > crossClassIouThreshold;
    });
    if (!overlapsExisting) {
      kept.push(item);
    }
  }
  return kept;
}

export function isCentralBox(box: BoundingBox): boolean {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  return cx >= 0.15 && cx <= 0.85 && cy >= 0.15 && cy <= 0.85;
}

export function isLikelyBanknoteCrop(canvas: HTMLCanvasElement): boolean {
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx || canvas.width < 16 || canvas.height < 16) return true;

    const gw = 48;
    const gh = 24;
    const tmp = document.createElement('canvas');
    tmp.width = gw;
    tmp.height = gh;
    const tctx = tmp.getContext('2d');
    if (!tctx) return true;
    tctx.drawImage(canvas, 0, 0, gw, gh);
    const { data } = tctx.getImageData(0, 0, gw, gh);

    let sumV = 0;
    let neonCount = 0;
    const total = gw * gh;
    for (let i = 0; i < total; i++) {
      const p = i * 4;
      const r = (data[p] ?? 0) / 255;
      const g = (data[p + 1] ?? 0) / 255;
      const b = (data[p + 2] ?? 0) / 255;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 1e-4 ? (maxC - minC) / maxC : 0;
      sumV += maxC;
      if (sat > 0.65 && maxC > 0.25) neonCount++;
    }

    const meanV = sumV / total;
    const neonFrac = neonCount / total;
    if (meanV < 0.14 || meanV > 0.96 || neonFrac > 0.35) {
      return false;
    }

    const desc = extractSpatialDescriptorFromCanvas(canvas);
    if (!desc) return true;
    const { bestCosine } = computeBestPrototypeSimilarity(desc);
    return bestCosine >= 0.94;
  } catch {
    return true;
  }
}

export function splitCentralForegroundValley(
  canvas: HTMLCanvasElement,
  fgBox: BoundingBox,
): BoundingBox[] {
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx || canvas.width < 32 || canvas.height < 32) {
      return [
        { x: fgBox.x, y: fgBox.y, w: fgBox.w * 0.52, h: fgBox.h },
        { x: fgBox.x + fgBox.w * 0.48, y: fgBox.y, w: fgBox.w * 0.52, h: fgBox.h },
      ];
    }

    const gw = 96;
    const gh = 96;
    const tmp = document.createElement('canvas');
    tmp.width = gw;
    tmp.height = gh;
    const tctx = tmp.getContext('2d');
    if (!tctx) return [];
    const sx = Math.max(0, Math.floor(canvas.width * fgBox.x));
    const sy = Math.max(0, Math.floor(canvas.height * fgBox.y));
    const sw = Math.max(16, Math.floor(canvas.width * fgBox.w));
    const sh = Math.max(16, Math.floor(canvas.height * fgBox.h));
    tctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, gw, gh);
    const { data } = tctx.getImageData(0, 0, gw, gh);

    const colEnergy = new Float32Array(gw);
    const rowEnergy = new Float32Array(gh);
    for (let y = 1; y < gh - 1; y++) {
      for (let x = 1; x < gw - 1; x++) {
        const lL = (data[(y * gw + (x - 1)) * 4] ?? 0) * 0.3 + (data[(y * gw + (x - 1)) * 4 + 1] ?? 0) * 0.59 + (data[(y * gw + (x - 1)) * 4 + 2] ?? 0) * 0.11;
        const lR = (data[(y * gw + (x + 1)) * 4] ?? 0) * 0.3 + (data[(y * gw + (x + 1)) * 4 + 1] ?? 0) * 0.59 + (data[(y * gw + (x + 1)) * 4 + 2] ?? 0) * 0.11;
        const lU = (data[((y - 1) * gw + x) * 4] ?? 0) * 0.3 + (data[((y - 1) * gw + x) * 4 + 1] ?? 0) * 0.59 + (data[((y - 1) * gw + x) * 4 + 2] ?? 0) * 0.11;
        const lD = (data[((y + 1) * gw + x) * 4] ?? 0) * 0.3 + (data[((y + 1) * gw + x) * 4 + 1] ?? 0) * 0.59 + (data[((y + 1) * gw + x) * 4 + 2] ?? 0) * 0.11;
        const grad = Math.abs(lR - lL) + Math.abs(lD - lU);
        colEnergy[x] = (colEnergy[x] ?? 0) + grad;
        rowEnergy[y] = (rowEnergy[y] ?? 0) + grad;
      }
    }

    const minCol = Math.floor(gw * 0.3);
    const maxCol = Math.ceil(gw * 0.7);
    let bestX = Math.floor(gw * 0.5);
    let minColVal = Infinity;
    for (let x = minCol; x <= maxCol; x++) {
      const val = colEnergy[x] ?? Infinity;
      if (val < minColVal) {
        minColVal = val;
        bestX = x;
      }
    }

    const minRow = Math.floor(gh * 0.3);
    const maxRow = Math.ceil(gh * 0.7);
    let bestY = Math.floor(gh * 0.5);
    let minRowVal = Infinity;
    for (let y = minRow; y <= maxRow; y++) {
      const val = rowEnergy[y] ?? Infinity;
      if (val < minRowVal) {
        minRowVal = val;
        bestY = y;
      }
    }

    const vx = bestX / gw;
    const hy = bestY / gh;
    const lrSplit: BoundingBox[] = [
      { x: fgBox.x, y: fgBox.y, w: Math.max(0.15, fgBox.w * (vx + 0.02)), h: fgBox.h },
      {
        x: fgBox.x + fgBox.w * Math.max(0, vx - 0.02),
        y: fgBox.y,
        w: Math.max(0.15, fgBox.w * (1 - vx + 0.02)),
        h: fgBox.h,
      },
    ];
    const tbSplit: BoundingBox[] = [
      { x: fgBox.x, y: fgBox.y, w: fgBox.w, h: Math.max(0.15, fgBox.h * (hy + 0.02)) },
      {
        x: fgBox.x,
        y: fgBox.y + fgBox.h * Math.max(0, hy - 0.02),
        w: fgBox.w,
        h: Math.max(0.15, fgBox.h * (1 - hy + 0.02)),
      },
    ];

    return minColVal <= minRowVal || fgBox.w >= fgBox.h * 0.85
      ? [...lrSplit, ...tbSplit]
      : [...tbSplit, ...lrSplit];
  } catch {
    return [];
  }
}

export function proposeHighTextureRegions(canvas: HTMLCanvasElement): BoundingBox[] {
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx || canvas.width < 32 || canvas.height < 32) return [];

    const gw = 96;
    const gh = Math.max(24, Math.round((canvas.height / canvas.width) * gw));
    const tmp = document.createElement('canvas');
    tmp.width = gw;
    tmp.height = gh;
    const tctx = tmp.getContext('2d');
    if (!tctx) return [];
    tctx.drawImage(canvas, 0, 0, gw, gh);
    const { data } = tctx.getImageData(0, 0, gw, gh);
    const [br, bg, bb] = estimateBorderColor(data, gw, gh);

    const cols = 8;
    const rows = 6;
    const cellScores = new Float32Array(cols * rows);
    const cellCounts = new Int32Array(cols * rows);

    for (let y = 1; y < gh - 1; y++) {
      const row = Math.min(rows - 1, Math.floor((y / gh) * rows));
      for (let x = 1; x < gw - 1; x++) {
        const col = Math.min(cols - 1, Math.floor((x / gw) * cols));
        const i = (y * gw + x) * 4;
        const r = data[i] ?? 0;
        const g = data[i + 1] ?? 0;
        const b = data[i + 2] ?? 0;
        const dist = Math.hypot(r - br, g - bg, b - bb);

        const lumL = (data[(y * gw + (x - 1)) * 4] ?? 0) * 0.3 + (data[(y * gw + (x - 1)) * 4 + 1] ?? 0) * 0.59 + (data[(y * gw + (x - 1)) * 4 + 2] ?? 0) * 0.11;
        const lumR = (data[(y * gw + (x + 1)) * 4] ?? 0) * 0.3 + (data[(y * gw + (x + 1)) * 4 + 1] ?? 0) * 0.59 + (data[(y * gw + (x + 1)) * 4 + 2] ?? 0) * 0.11;
        const lumU = (data[((y - 1) * gw + x) * 4] ?? 0) * 0.3 + (data[((y - 1) * gw + x) * 4 + 1] ?? 0) * 0.59 + (data[((y - 1) * gw + x) * 4 + 2] ?? 0) * 0.11;
        const lumD = (data[((y + 1) * gw + x) * 4] ?? 0) * 0.3 + (data[((y + 1) * gw + x) * 4 + 1] ?? 0) * 0.59 + (data[((y + 1) * gw + x) * 4 + 2] ?? 0) * 0.11;
        const grad = Math.abs(lumR - lumL) + Math.abs(lumD - lumU);

        const cIdx = row * cols + col;
        cellScores[cIdx] = (cellScores[cIdx] ?? 0) + grad * 1.4 + dist * 0.6;
        cellCounts[cIdx] = (cellCounts[cIdx] ?? 0) + 1;
      }
    }

    const candidates: { cx: number; cy: number; score: number }[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cx = (c + 0.5) / cols;
        const cy = (r + 0.5) / rows;
        if (cx < 0.15 || cx > 0.85 || cy < 0.15 || cy > 0.85) continue;
        const idx = r * cols + c;
        const cnt = cellCounts[idx] ?? 0;
        if (!cnt) continue;
        candidates.push({
          cx,
          cy,
          score: (cellScores[idx] ?? 0) / cnt,
        });
      }
    }
    candidates.sort((a, b) => b.score - a.score);

    const peaks: { cx: number; cy: number }[] = [];
    for (const cand of candidates) {
      if (peaks.every((p) => Math.hypot(p.cx - cand.cx, p.cy - cand.cy) >= 0.2)) {
        peaks.push({ cx: cand.cx, cy: cand.cy });
        if (peaks.length >= 4) break;
      }
    }

    const scales = [0.3, 0.42, 0.55];
    const proposals: BoundingBox[] = [];
    for (const peak of peaks) {
      for (const scale of scales) {
        const w = scale;
        const h = scale;
        const x = Math.max(0, Math.min(1 - w, peak.cx - w / 2));
        const y = Math.max(0, Math.min(1 - h, peak.cy - h / 2));
        proposals.push({ x, y, w, h });
      }
    }
    return proposals;
  } catch {
    return [];
  }
}

async function classifyCropBestOrientation(
  crop: HTMLCanvasElement,
  sceneBg?: SceneBackgroundModel,
): Promise<{ classification: Classification; bestCanvas: HTMLCanvasElement; isValidBanknote: boolean }> {
  const energy = computeCropTextureEnergy(crop);
  if (energy.edgeDensity < 0.015 && energy.colorVariance < 0.0015) {
    return {
      classification: {
        id: '100-paper',
        confidence: 0,
        probabilities: [],
        source: 'heuristic',
        note: 'rejected-low-texture-energy',
      },
      bestCanvas: crop,
      isValidBanknote: false,
    };
  }

  const { canvas: cleanedCrop } = eraseBackgroundToWhite(crop, sceneBg);
  const tight = tightenCropToBanknoteInterior(cleanedCrop);
  const pcaAngle = computePcaAngleDegrees(tight);
  const deskewAngle = -pcaAngle;

  const dedupeAngles = (angles: number[], existing: number[] = []) => {
    const out: number[] = [];
    for (const angle of angles) {
      const norm = ((angle % 360) + 360) % 360;
      const isDup = [...existing, ...out].some((a) => {
        const diff = Math.abs(a - norm);
        return Math.min(diff, 360 - diff) < 6;
      });
      if (!isDup) out.push(norm);
    }
    return out;
  };

  // Stage 1: Evaluate PCA-aligned orientations first
  const pcaAngles = dedupeAngles([deskewAngle, deskewAngle + 180]);
  let bestCls: Classification | null = null;
  let bestCanvas = tight;

  for (const angle of pcaAngles) {
    const candidateCanvas = deskewCanvasByAngle(tight, angle);
    const rawCls = await classifyBanknoteWithTFJS(candidateCanvas, { skipAutoCrop: true });
    const cls = fuseTfjsWithGenuineKnn(rawCls, candidateCanvas, { decayFactor: 320 });
    if (!bestCls || cls.confidence > bestCls.confidence) {
      bestCls = cls;
      bestCanvas = candidateCanvas;
    }
  }

  // Stage 2: Only evaluate 4 cardinal angles if best PCA orientation confidence < 0.55
  if (!bestCls || bestCls.confidence < 0.55) {
    const cardinalAngles = dedupeAngles([0, 90, 180, 270], pcaAngles);
    for (const angle of cardinalAngles) {
      const candidateCanvas = deskewCanvasByAngle(tight, angle);
      const rawCls = await classifyBanknoteWithTFJS(candidateCanvas, { skipAutoCrop: true });
      const cls = fuseTfjsWithGenuineKnn(rawCls, candidateCanvas, { decayFactor: 320 });
      if (!bestCls || cls.confidence > bestCls.confidence) {
        bestCls = cls;
        bestCanvas = candidateCanvas;
      }
    }
  }

  const finalCls = await reinforceClassificationWithOcr(
    bestCls ?? (await classifyBanknoteWithTFJS(tight, { skipAutoCrop: true })),
    bestCanvas,
  );
  const isValidBanknote = isLikelyBanknoteCrop(bestCanvas);
  return { classification: finalCls, bestCanvas, isValidBanknote };
}

function toCropPreviewUrl(canvas: HTMLCanvasElement): string | undefined {
  try {
    return canvas.toDataURL('image/jpeg', 0.85);
  } catch {
    return undefined;
  }
}

function toDetectedItem(
  classification: Classification,
  box: BoundingBox,
  cropCanvas?: HTMLCanvasElement,
  engine: 'yolo' | 'tfjs' = 'tfjs',
): DetectedNoteItem | null {
  const matched = banknotes.find((b) => b.id === classification.id);
  if (!matched) return null;
  const cropUrl = cropCanvas ? toCropPreviewUrl(cropCanvas) : undefined;
  return {
    id: classification.id,
    value: matched.value,
    substrate: matched.substrate === 'polymer' ? 'بوليمر' : 'ورقي',
    confidence: classification.confidence,
    source: classification.source,
    engine,
    ...(classification.modelError ? { modelError: classification.modelError } : {}),
    ...(cropUrl ? { cropUrl } : {}),
    box,
    top3: classification.probabilities.slice(0, 3).map((p) => {
      const note = banknotes.find((b) => b.id === p.id);
      return {
        id: p.id,
        value: note?.value ?? 0,
        substrate: note?.substrate === 'polymer' ? 'بوليمر' : 'ورقي',
        score: p.score,
      };
    }),
  };
}

function toDetectedItemFromYolo(
  detection: YoloDetection,
  sourceCanvas: HTMLCanvasElement,
): DetectedNoteItem | null {
  const crop = cropBoxToCanvas(sourceCanvas, detection.box);
  return toDetectedItem(yoloDetectionToClassification(detection), detection.box, crop, 'yolo');
}

/**
 * Share of the padded canvas width/height occupied by the source image. 0.6
 * leaves ~20% of the image's own size as neutral border on every side, which is
 * the context YOLOv8 saw during training.
 */
export const EXAMINER_CONTEXT_FILL_RATIO = 0.6;
/** Neutral gray used by the training letterbox; keeps the corners unambiguous. */
export const EXAMINER_CONTEXT_PADDING_COLOR = 'rgb(114, 114, 114)';

export interface PaddedContextLayout {
  canvasWidth: number;
  canvasHeight: number;
  dx: number;
  dy: number;
  drawWidth: number;
  drawHeight: number;
}

/**
 * Pure geometry for the padded-context retry: the source is drawn unscaled and
 * centered inside a larger canvas that preserves its aspect ratio, so all four
 * note edges gain visible background. Returns `null` when the input is too
 * small or the fill ratio would leave no border.
 */
export function computePaddedContextLayout(
  width: number,
  height: number,
  fillRatio = EXAMINER_CONTEXT_FILL_RATIO,
): PaddedContextLayout | null {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  if (width < 8 || height < 8) return null;
  if (!Number.isFinite(fillRatio) || fillRatio <= 0.2 || fillRatio >= 1) return null;

  const canvasWidth = Math.round(width / fillRatio);
  const canvasHeight = Math.round(height / fillRatio);
  const dx = Math.floor((canvasWidth - width) / 2);
  const dy = Math.floor((canvasHeight - height) / 2);
  if (dx < 1 || dy < 1) return null;

  return { canvasWidth, canvasHeight, dx, dy, drawWidth: width, drawHeight: height };
}

/**
 * Builds the padded-context canvas used when a note is cropped edge-to-edge
 * (mobile wide camera / Auto-Scan). Returns `null` when a 2D context is
 * unavailable so callers can skip the pass instead of feeding a blank frame to
 * the detector.
 */
export function createPaddedContextCanvas(
  source: HTMLCanvasElement,
  fillRatio = EXAMINER_CONTEXT_FILL_RATIO,
): HTMLCanvasElement | null {
  try {
    const layout = computePaddedContextLayout(source.width, source.height, fillRatio);
    if (!layout) return null;
    const out = document.createElement('canvas');
    out.width = layout.canvasWidth;
    out.height = layout.canvasHeight;
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = EXAMINER_CONTEXT_PADDING_COLOR;
    ctx.fillRect(0, 0, layout.canvasWidth, layout.canvasHeight);
    ctx.drawImage(source, layout.dx, layout.dy, layout.drawWidth, layout.drawHeight);
    return out;
  } catch {
    return null;
  }
}

/**
 * Injection seam for the examiner retry ladder. Production uses the defaults
 * below; tests override the hooks to assert pass order without a real canvas.
 */
export interface ExaminerYoloRuntime {
  detect: (
    canvas: HTMLCanvasElement,
    options: { confidenceThreshold: number },
  ) => Promise<YoloDetectionResult>;
  rotate: (canvas: HTMLCanvasElement, angleDeg: number) => HTMLCanvasElement;
  centralCrop: (canvas: HTMLCanvasElement) => HTMLCanvasElement;
  paddedContext: (canvas: HTMLCanvasElement) => HTMLCanvasElement | null;
}

/**
 * Examiner-page helper: use the YOLO detector as the primary single-note
 * classifier. The acceptance threshold is deliberately lower than the
 * multi-note `/audio` pipeline (0.22 vs 0.38) because a single centered note
 * photographed at home often scores lower than a clean dataset crop, and the
 * examiner flow has no total-value risk if one note is accepted.
 *
 * Before returning an unrecognized classification it tries:
 *   1. the full frame,
 *   2. 90°/180°/270° rotations (phones often store portrait pixels sideways),
 *   3. a padded-context copy (source at ~60% of the frame, neutral gray border)
 *      and its 90°/180°/270° rotations — mobile wide captures crop the note
 *      edge-to-edge, which is out of the training distribution,
 *   4. a central 75% crop and its 90°/270° rotations.
 *
 * There is deliberately no TF.js fallback: the legacy classifier guesses
 * 100/200 EGP notes as 5 EGP often enough to corrupt prefix validation and
 * raise false suspicion alerts. When every pass misses, the result is marked
 * `unrecognized` with a diagnostic `fallbackReason` so the UI can ask for a
 * retake instead of presenting a guess.
 */
export const EXAMINER_YOLO_CONFIDENCE = 0.22;
const CENTRAL_CROP_BOX: BoundingBox = { x: 0.125, y: 0.125, w: 0.75, h: 0.75 };

export async function classifyBanknoteWithYolo(
  canvas: HTMLCanvasElement,
  runtime: Partial<ExaminerYoloRuntime> = {},
): Promise<Classification> {
  const rt: ExaminerYoloRuntime = {
    detect: runtime.detect ?? detectBanknotesWithYolo,
    rotate: runtime.rotate ?? deskewCanvasByAngle,
    centralCrop: runtime.centralCrop ?? ((input) => cropBoxToCanvas(input, CENTRAL_CROP_BOX)),
    paddedContext: runtime.paddedContext ?? createPaddedContextCanvas,
  };

  const yoloOptions = { confidenceThreshold: EXAMINER_YOLO_CONFIDENCE };
  const firstPass = await rt.detect(canvas, yoloOptions);
  const bestRef: { current: YoloDetection | null } = {
    current: firstPass.available ? pickBestYoloDetection(firstPass.detections) : null,
  };
  let maxConfidence = firstPass.maxConfidence;
  const loadError = firstPass.available ? '' : firstPass.error ?? 'unknown';

  const consider = (candidate: HTMLCanvasElement): Promise<YoloDetection | null> =>
    rt.detect(candidate, yoloOptions).then((result) => {
      if (result.maxConfidence > maxConfidence) maxConfidence = result.maxConfidence;
      const detection = result.available ? pickBestYoloDetection(result.detections) : null;
      if (detection && (!bestRef.current || detection.confidence > bestRef.current.confidence)) {
        bestRef.current = detection;
      }
      return detection;
    });

  if (firstPass.available && !bestRef.current) {
    for (const angle of [90, 180, 270]) {
      const rotated = rt.rotate(canvas, angle);
      if (rotated === canvas) continue;
      const detection = await consider(rotated);
      if (detection && detection.confidence >= 0.6) break;
    }
  }

  // Edge-to-edge crops (wide 2.1:1 camera, Auto-Scan) hide the note's border, so
  // YOLO sees no background context. Re-run with the note centered on a neutral
  // gray canvas before giving up on the detector.
  if (firstPass.available && !bestRef.current) {
    const padded = rt.paddedContext(canvas);
    if (padded && padded !== canvas) {
      await consider(padded);
      if (!bestRef.current) {
        for (const angle of [90, 180, 270]) {
          const rotated = rt.rotate(padded, angle);
          if (rotated === padded) continue;
          const detection = await consider(rotated);
          if (detection && detection.confidence >= 0.6) break;
        }
      }
    }
  }

  if (firstPass.available && !bestRef.current) {
    const centralCrop = rt.centralCrop(canvas);
    await consider(centralCrop);
    if (!bestRef.current) {
      for (const angle of [90, 270]) {
        const rotated = rt.rotate(centralCrop, angle);
        if (rotated === centralCrop) continue;
        const detection = await consider(rotated);
        if (detection && detection.confidence >= 0.6) break;
      }
    }
  }

  const best = bestRef.current;
  if (best) return yoloDetectionToClassification(best);

  // No TF.js fallback: a guessed denomination here would poison prefix
  // validation and produce false suspicion alerts. Return an explicit
  // unrecognized state with the exact detector diagnostic instead.
  const fallbackReason = firstPass.available
    ? `YOLO 0 detections (maxConf=${maxConfidence.toFixed(3)})`
    : `YOLO load error: ${loadError}`;
  console.warn(`[multiBanknoteDetector] ${fallbackReason}; returning unrecognized state (no TF.js fallback).`);
  return {
    id: '',
    confidence: 0,
    probabilities: [],
    source: 'model',
    engine: 'yolo',
    unrecognized: true,
    fallbackReason,
    note: 'لم يتم التعرف على العملة بوضوح. أعد التصوير في إضاءة أوضح وتأكد من ظهور العملة كاملة داخل الإطار. لم يُستخدم أي تقدير بديل.',
  };
}

export async function detectBanknotesPreservingSingle(
  canvas: HTMLCanvasElement,
  options?: { forceMultiNote?: boolean },
): Promise<MultiBanknoteDetectionResult> {
  const forceMulti = Boolean(options?.forceMultiNote);

  // Primary detector: YOLOv8n ONNX. It handles single notes, multiple notes,
  // angled notes and busy backgrounds far better than the handcrafted blob
  // splitter below. The legacy pipeline is kept only as a fallback for
  // browsers where the ONNX/WASM runtime cannot initialise.
  const yolo = await detectBanknotesWithYolo(canvas);
  // Diagnostic status for callers that must not present a legacy guess as a
  // recognition result (e.g. the /audio assistant).
  const yoloFallbackStatus = {
    yoloStatus: yolo.available ? ('miss' as const) : ('unavailable' as const),
    yoloMaxConfidence: yolo.maxConfidence,
    ...(yolo.error ? { yoloError: yolo.error } : {}),
  };
  if (yolo.available && yolo.detections.length) {
    const items = yolo.detections
      .map((detection) => toDetectedItemFromYolo(detection, canvas))
      .filter((item): item is DetectedNoteItem => item !== null)
      .filter((item) => item.confidence >= 0.38);
    if (items.length) {
      const deduped = suppressOverlappingBoxes(items, 0.45);
      return {
        notes: deduped,
        totalEgp: sumDetectedBanknotes(deduped),
        isMultiNote: deduped.length > 1,
        yoloStatus: 'hit',
        yoloMaxConfidence: yolo.maxConfidence,
      };
    }
  }

  const components = detectSeparatedForegroundComponents(canvas);

  let candidateBoxes: BoundingBox[] = [];
  if (components.length >= 2) {
    const centralComponents = components.filter(isCentralBox);
    const activeComponents = centralComponents.length >= 2 ? centralComponents : components;
    candidateBoxes = [
      ...activeComponents.map((b) => padBoundingBox(b, 0.08)),
      ...proposeHighTextureRegions(canvas).slice(0, 4),
    ];
  } else if (forceMulti) {
    const centralFg = components[0] && isCentralBox(components[0])
      ? components[0]
      : { x: 0.14, y: 0.14, w: 0.72, h: 0.72 };
    const valleySplits = splitCentralForegroundValley(canvas, centralFg);
    const textureProposals = proposeHighTextureRegions(canvas).slice(0, 6);
    candidateBoxes = [...valleySplits, ...textureProposals];
  }

  // Strict single-note preservation: if < 2 separated blobs and not forced, never split
  if (candidateBoxes.length >= 2) {
    const sceneBg = buildSceneBackgroundModel(canvas);
    const rankedCandidates = candidateBoxes
      .filter((box) => isCentralBox(box) || components.length >= 2)
      .map((box) => {
        const crop = cropBoxToCanvas(canvas, box);
        const energy = computeCropTextureEnergy(crop);
        return { box, crop, score: energy.score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);

    const rawItems: DetectedNoteItem[] = [];
    for (const { box, crop } of rankedCandidates) {
      const { classification, bestCanvas, isValidBanknote } = await classifyCropBestOrientation(
        crop,
        sceneBg,
      );
      if (!isValidBanknote) continue;
      const item = toDetectedItem(classification, box, bestCanvas);
      if (item && item.confidence >= 0.36) {
        rawItems.push(item);
      }
    }
    const filtered = suppressClassAwareOverlappingBoxes(rawItems, 0.25, 0.4);
    if (filtered.length >= 2) {
      return {
        notes: filtered,
        totalEgp: sumDetectedBanknotes(filtered),
        isMultiNote: true,
        ...yoloFallbackStatus,
      };
    }
  }

  // Exact original single-note flow
  const singleCls = await classifyBanknoteWithTFJS(canvas);
  const singleItem = toDetectedItem(singleCls, { x: 0, y: 0, w: 1, h: 1 });
  const notes = singleItem ? [singleItem] : [];
  return {
    notes,
    totalEgp: sumDetectedBanknotes(notes),
    isMultiNote: false,
    ...yoloFallbackStatus,
  };
}
