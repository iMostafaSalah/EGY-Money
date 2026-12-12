import genuinePrototypesData from '@/data/genuinePrototypes.json';
import type { Classification } from './tfjsClassifier';

export interface PrototypeEntry {
  id: string;
  v: number[];
}

export interface GenuinePrototypesIndex {
  version: number;
  dims: number;
  descriptor: string;
  centroids: Record<string, number[]>;
  prototypes: PrototypeEntry[];
}

export interface KnnMatchResult {
  id: string;
  confidence: number;
  probabilities: { id: string; score: number }[];
}

const PROTOTYPE_INDEX = genuinePrototypesData as GenuinePrototypesIndex;

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function labF(t: number): number {
  return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16.0 / 116.0;
}

export function cosineDot(a: readonly number[], b: readonly number[]): number {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += (a[i] ?? 0) * (b[i] ?? 0);
  }
  return sum;
}

export function extractSpatialDescriptorFromCanvas(canvas: HTMLCanvasElement): number[] | null {
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx || canvas.width < 8 || canvas.height < 8) return null;

    const gw = 64;
    const gh = 32;
    const tmp = document.createElement('canvas');
    tmp.width = gw;
    tmp.height = gh;
    const tctx = tmp.getContext('2d');
    if (!tctx) return null;
    tctx.drawImage(canvas, 0, 0, gw, gh);
    const { data } = tctx.getImageData(0, 0, gw, gh);

    const total = gw * gh;
    const L = new Float32Array(total);
    const A = new Float32Array(total);
    const B = new Float32Array(total);
    const lum = new Float32Array(total);

    for (let i = 0; i < total; i++) {
      const p = i * 4;
      const r = (data[p] ?? 0) / 255;
      const g = (data[p + 1] ?? 0) / 255;
      const b = (data[p + 2] ?? 0) / 255;

      lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;

      const lr = srgbToLinear(r);
      const lg = srgbToLinear(g);
      const lb = srgbToLinear(b);
      const x = (lr * 0.4124 + lg * 0.3576 + lb * 0.1805) / 0.95047;
      const y = (lr * 0.2126 + lg * 0.7152 + lb * 0.0722) / 1.0;
      const z = (lr * 0.0193 + lg * 0.1192 + lb * 0.9505) / 1.08883;

      const fx = labF(x);
      const fy = labF(y);
      const fz = labF(z);
      L[i] = (116.0 * fy - 16.0) / 100.0;
      A[i] = (500.0 * (fx - fy) + 128.0) / 255.0;
      B[i] = (200.0 * (fy - fz) + 128.0) / 255.0;
    }

    const hx = new Float32Array(total);
    const vy = new Float32Array(total);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const idx = y * gw + x;
        if (x > 0 && x + 1 < gw) {
          hx[idx] = Math.abs((lum[idx + 1] ?? 0) - (lum[idx - 1] ?? 0));
        }
        if (y > 0 && y + 1 < gh) {
          vy[idx] = Math.abs((lum[idx + gw] ?? 0) - (lum[idx - gw] ?? 0));
        }
      }
    }

    const feats: number[] = [];
    for (let row = 0; row < 2; row++) {
      const y0 = row * 16;
      const y1 = y0 + 16;
      for (let col = 0; col < 4; col++) {
        const x0 = col * 16;
        const x1 = x0 + 16;
        const n = 256;
        let sL = 0, sA = 0, sB = 0, sHx = 0, sVy = 0;
        for (let yy = y0; yy < y1; yy++) {
          for (let xx = x0; xx < x1; xx++) {
            const idx = yy * gw + xx;
            sL += L[idx] ?? 0;
            sA += A[idx] ?? 0;
            sB += B[idx] ?? 0;
            sHx += hx[idx] ?? 0;
            sVy += vy[idx] ?? 0;
          }
        }
        const mL = sL / n;
        const mA = sA / n;
        const mB = sB / n;
        let vL = 0, vA = 0, vB = 0;
        for (let yy = y0; yy < y1; yy++) {
          for (let xx = x0; xx < x1; xx++) {
            const idx = yy * gw + xx;
            const dL = (L[idx] ?? 0) - mL;
            const dA = (A[idx] ?? 0) - mA;
            const dB = (B[idx] ?? 0) - mB;
            vL += dL * dL;
            vA += dA * dA;
            vB += dB * dB;
          }
        }
        feats.push(
          mL,
          mA,
          mB,
          Math.sqrt(vL / n),
          Math.sqrt(vA / n),
          Math.sqrt(vB / n),
          sHx / n,
          sVy / n,
        );
      }
    }

    let normSq = 0;
    for (const f of feats) normSq += f * f;
    const norm = Math.sqrt(normSq);
    if (norm <= 1e-6) return null;
    return feats.map((f) => f / norm);
  } catch {
    return null;
  }
}

export function squaredEuclidean(a: readonly number[], b: readonly number[]): number {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    sum += d * d;
  }
  return sum;
}

export function matchGenuinePrototypesKnn(
  descriptor: readonly number[],
  k = 5,
  decayFactor = 450,
): KnnMatchResult {
  const scored = PROTOTYPE_INDEX.prototypes
    .map((p) => {
      const distSq = squaredEuclidean(descriptor, p.v);
      return {
        id: p.id,
        distSq,
        sim: Math.exp(-distSq * decayFactor),
      };
    })
    .sort((a, b) => a.distSq - b.distSq);

  const topK = scored.slice(0, Math.max(1, k));
  const classScores = new Map<string, number>();

  for (const id of Object.keys(PROTOTYPE_INDEX.centroids)) {
    const centroid = PROTOTYPE_INDEX.centroids[id];
    const cSim = centroid ? Math.exp(-squaredEuclidean(descriptor, centroid) * decayFactor) : 0;
    classScores.set(id, cSim * 1.5);
  }

  for (const item of topK) {
    classScores.set(item.id, (classScores.get(item.id) ?? 0) + item.sim);
  }

  const totalScore = [...classScores.values()].reduce((acc, v) => acc + v, 0) || 1;
  const probabilities = [...classScores.entries()]
    .map(([id, score]) => ({ id, score: score / totalScore }))
    .sort((a, b) => b.score - a.score);

  const top = probabilities[0] ?? { id: '100-paper', score: 0 };
  return {
    id: top.id,
    confidence: top.score,
    probabilities,
  };
}

export function fuseTfjsWithGenuineKnn(
  tfjsResult: Classification,
  canvas: HTMLCanvasElement,
  options?: { decayFactor?: number },
): Classification {
  const desc = extractSpatialDescriptorFromCanvas(canvas);
  if (!desc) return tfjsResult;

  const knn = matchGenuinePrototypesKnn(desc, 5, options?.decayFactor ?? 450);
  const knnMap = new Map(knn.probabilities.map((p) => [p.id, p.score]));
  const tfMap = new Map(tfjsResult.probabilities.map((p) => [p.id, p.score]));
  const allIds = new Set([...knnMap.keys(), ...tfMap.keys()]);

  const tfWeight = tfjsResult.confidence >= 0.78 ? 0.7 : 0.42;
  const knnWeight = 1 - tfWeight;

  const fused = [...allIds]
    .map((id) => ({
      id,
      score: (tfMap.get(id) ?? 0) * tfWeight + (knnMap.get(id) ?? 0) * knnWeight,
    }))
    .sort((a, b) => b.score - a.score);

  const top = fused[0];
  if (!top) return tfjsResult;

  return {
    ...tfjsResult,
    id: top.id,
    confidence: Math.min(0.99, Math.max(0.01, top.score)),
    probabilities: fused,
  };
}

export function getGenuinePrototypesStats(): {
  prototypeCount: number;
  classCount: number;
  dims: number;
} {
  return {
    prototypeCount: PROTOTYPE_INDEX.prototypes.length,
    classCount: Object.keys(PROTOTYPE_INDEX.centroids).length,
    dims: PROTOTYPE_INDEX.dims,
  };
}

export function computeBestPrototypeSimilarity(descriptor: readonly number[]): {
  bestDistSq: number;
  bestCosine: number;
  bestId: string;
} {
  let bestDistSq = Infinity;
  let bestCosine = 0;
  let bestId = '100-paper';
  for (const p of PROTOTYPE_INDEX.prototypes) {
    const distSq = squaredEuclidean(descriptor, p.v);
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestCosine = cosineDot(descriptor, p.v);
      bestId = p.id;
    }
  }
  return { bestDistSq, bestCosine, bestId };
}
