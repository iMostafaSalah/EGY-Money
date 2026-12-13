import { banknotes } from '@/data/cbeDatabase';
import type { Classification } from './tfjsClassifier';

export const YOLO_MODEL_URL = '/models/egp_yolov8n.onnx';
export const YOLO_INPUT_SIZE = 640;
export const YOLO_NUM_CLASSES = 14;
export const YOLO_NUM_ANCHORS = 8400;
export const YOLO_CONFIDENCE_THRESHOLD = 0.38;
export const YOLO_IOU_THRESHOLD = 0.45;

export interface YoloClassMeta {
  classId: number;
  id: string;
  egpValue: number;
  material: 'ورقي' | 'بوليمر';
  label: string;
}

/**
 * The exported model's `data.yaml` / ONNX metadata contains numeric Roboflow
 * class names:
 *   names: ['0', '1', '10', '11', '12', '13', '2', '3', '4', '5', '6', '7', '8', '9']
 * (Roboflow sorted the source folder names as strings, not numerically).
 *
 * The authoritative class -> denomination mapping below comes from the
 * `test/labels/*.txt` annotations that shipped with the dataset
 * (`.../primary_egp_capture/genuine/test/labels`). Every annotation group is
 * named `<denomination>-<side>` and contains exactly one class id:
 *   0=10-back, 3=10-front, 1=5-back, 12=5-front,
 *   2=50-front, 10=50-back, 7=20-back, 11=20-front,
 *   6=100-back, 13=100-front, 8=200-front, 9=200-back.
 * Classes 4 and 5 come from the dataset's `generated_image_*` samples and are
 * the 10 EGP and 20 EGP polymer notes respectively.
 *
 * Several classes share the same catalog id on purpose: the detector treats a
 * front/back pair as one denomination and aggregates their scores.
 */
export const YOLO_CLASS_MAP: readonly YoloClassMeta[] = [
  { classId: 0, id: '10-paper', egpValue: 10, material: 'ورقي', label: '10 جنيه (ورقي)' },
  { classId: 1, id: '5-paper', egpValue: 5, material: 'ورقي', label: '5 جنيه (ورقي)' },
  { classId: 2, id: '50-paper', egpValue: 50, material: 'ورقي', label: '50 جنيه (ورقي)' },
  { classId: 3, id: '10-paper', egpValue: 10, material: 'ورقي', label: '10 جنيه (ورقي)' },
  { classId: 4, id: '10-polymer', egpValue: 10, material: 'بوليمر', label: '10 جنيه (بوليمر)' },
  { classId: 5, id: '20-polymer', egpValue: 20, material: 'بوليمر', label: '20 جنيه (بوليمر)' },
  { classId: 6, id: '100-paper', egpValue: 100, material: 'ورقي', label: '100 جنيه (ورقي)' },
  { classId: 7, id: '20-paper', egpValue: 20, material: 'ورقي', label: '20 جنيه (ورقي)' },
  { classId: 8, id: '200-paper', egpValue: 200, material: 'ورقي', label: '200 جنيه (ورقي)' },
  { classId: 9, id: '200-paper', egpValue: 200, material: 'ورقي', label: '200 جنيه (ورقي)' },
  { classId: 10, id: '50-paper', egpValue: 50, material: 'ورقي', label: '50 جنيه (ورقي)' },
  { classId: 11, id: '20-paper', egpValue: 20, material: 'ورقي', label: '20 جنيه (ورقي)' },
  { classId: 12, id: '5-paper', egpValue: 5, material: 'ورقي', label: '5 جنيه (ورقي)' },
  { classId: 13, id: '100-paper', egpValue: 100, material: 'ورقي', label: '100 جنيه (ورقي)' },
];

export interface YoloBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface YoloDetection {
  classId: number;
  id: string;
  label: string;
  egpValue: number;
  material: 'ورقي' | 'بوليمر';
  confidence: number;
  box: YoloBox;
  probabilities: { id: string; score: number }[];
}

export interface YoloDetectionResult {
  detections: YoloDetection[];
  available: boolean;
  /**
   * Highest class score seen in the raw output, even when it stays below the
   * acceptance threshold. This is what makes a silent fallback diagnosable:
   * "0 detections (maxConf=0.31)" means the model ran but was not confident,
   * while "0 detections (maxConf=0.000)" usually means a broken preprocessing.
   */
  maxConfidence: number;
  error?: string;
}

export interface YoloParseResult {
  detections: YoloDetection[];
  maxConfidence: number;
}

export interface LetterboxMeta {
  tensorData: Float32Array;
  scale: number;
  dx: number;
  dy: number;
  origW: number;
  origH: number;
}

let ortSessionPromise: Promise<import('onnxruntime-web').InferenceSession | null> | undefined;
let lastYoloError = '';

export function getLastYoloError(): string {
  return lastYoloError;
}

export function preprocessYoloLetterbox(
  canvas: HTMLCanvasElement,
  targetSize = YOLO_INPUT_SIZE,
): LetterboxMeta | null {
  try {
    if (typeof document === 'undefined' || canvas.width < 8 || canvas.height < 8) return null;
    const origW = canvas.width;
    const origH = canvas.height;
    const scale = Math.min(targetSize / origW, targetSize / origH);
    const nw = Math.max(1, Math.round(origW * scale));
    const nh = Math.max(1, Math.round(origH * scale));
    const dx = Math.floor((targetSize - nw) / 2);
    const dy = Math.floor((targetSize - nh) / 2);

    const tmp = document.createElement('canvas');
    tmp.width = targetSize;
    tmp.height = targetSize;
    const ctx = tmp.getContext('2d');
    if (!ctx) return null;

    // YOLOv8/Ultralytics letterbox padding is the standard gray value.
    ctx.fillStyle = 'rgb(114, 114, 114)';
    ctx.fillRect(0, 0, targetSize, targetSize);
    ctx.drawImage(canvas, 0, 0, origW, origH, dx, dy, nw, nh);

    const { data } = ctx.getImageData(0, 0, targetSize, targetSize);
    const hw = targetSize * targetSize;
    const tensorData = new Float32Array(3 * hw);

    // Ultralytics expects RGB in [0, 1] laid out as NCHW.
    for (let i = 0; i < hw; i++) {
      const p = i * 4;
      tensorData[i] = (data[p] ?? 0) / 255;
      tensorData[hw + i] = (data[p + 1] ?? 0) / 255;
      tensorData[2 * hw + i] = (data[p + 2] ?? 0) / 255;
    }

    return { tensorData, scale, dx, dy, origW, origH };
  } catch {
    return null;
  }
}

function yoloBoxIoU(a: YoloBox, b: YoloBox): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (!inter) return 0;
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

export function parseYoloDetectionsWithStats(
  outputData: Float32Array,
  meta: Pick<LetterboxMeta, 'scale' | 'dx' | 'dy' | 'origW' | 'origH'>,
  options?: {
    confidenceThreshold?: number;
    iouThreshold?: number;
    numClasses?: number;
    numAnchors?: number;
  },
): YoloParseResult {
  const confThresh = options?.confidenceThreshold ?? YOLO_CONFIDENCE_THRESHOLD;
  const iouThresh = options?.iouThreshold ?? YOLO_IOU_THRESHOLD;
  const numClasses = options?.numClasses ?? YOLO_NUM_CLASSES;
  const numAnchors = options?.numAnchors ?? YOLO_NUM_ANCHORS;

  if (outputData.length < (4 + numClasses) * numAnchors) {
    return { detections: [], maxConfidence: 0 };
  }

  const raw: YoloDetection[] = [];
  const { scale, dx, dy, origW, origH } = meta;
  let maxConfidence = 0;

  for (let a = 0; a < numAnchors; a++) {
    let bestClassId = -1;
    let bestScore = -1;
    for (let c = 0; c < numClasses; c++) {
      const score = outputData[(4 + c) * numAnchors + a] ?? 0;
      if (score > bestScore) {
        bestScore = score;
        bestClassId = c;
      }
    }

    if (bestClassId >= 0 && Number.isFinite(bestScore) && bestScore > maxConfidence) {
      maxConfidence = bestScore;
    }
    if (bestScore < confThresh || bestClassId < 0) continue;
    const classMeta = YOLO_CLASS_MAP[bestClassId];
    if (!classMeta) continue;

    const cx = outputData[a] ?? 0;
    const cy = outputData[numAnchors + a] ?? 0;
    const bw = outputData[2 * numAnchors + a] ?? 0;
    const bh = outputData[3 * numAnchors + a] ?? 0;

    // Undo letterbox padding + scale to return to original canvas pixels, then
    // normalize to 0..1 because all downstream UI/overlay code uses fractions.
    const x1 = Math.max(0, Math.min(origW, (cx - bw / 2 - dx) / scale));
    const y1 = Math.max(0, Math.min(origH, (cy - bh / 2 - dy) / scale));
    const x2 = Math.max(0, Math.min(origW, (cx + bw / 2 - dx) / scale));
    const y2 = Math.max(0, Math.min(origH, (cy + bh / 2 - dy) / scale));

    const nw = (x2 - x1) / Math.max(1, origW);
    const nh = (y2 - y1) / Math.max(1, origH);
    if (nw <= 0.02 || nh <= 0.02) continue;

    // Aggregate front/back class scores into one probability per catalog id.
    const byCatalogId = new Map<string, number>();
    for (const note of banknotes) byCatalogId.set(note.id, 0);
    for (let c = 0; c < numClasses; c++) {
      const m = YOLO_CLASS_MAP[c];
      if (!m) continue;
      const s = outputData[(4 + c) * numAnchors + a] ?? 0;
      if (s > (byCatalogId.get(m.id) ?? 0)) {
        byCatalogId.set(m.id, s);
      }
    }
    const probSum = [...byCatalogId.values()].reduce((acc, v) => acc + v, 0) || 1;
    const probabilities = [...byCatalogId.entries()]
      .map(([id, s]) => ({ id, score: s / probSum }))
      .filter((p) => p.score > 0)
      .sort((a, b) => b.score - a.score);

    raw.push({
      classId: bestClassId,
      id: classMeta.id,
      label: classMeta.label,
      egpValue: classMeta.egpValue,
      material: classMeta.material,
      confidence: bestScore,
      box: { x: x1 / origW, y: y1 / origH, w: nw, h: nh },
      probabilities,
    });
  }

  raw.sort((a, b) => b.confidence - a.confidence);
  const kept: YoloDetection[] = [];
  for (const det of raw) {
    // Class-agnostic NMS: one physical note should produce one detection even
    // if the model also fired a front/back sibling class on the same box.
    if (kept.every((k) => yoloBoxIoU(k.box, det.box) <= iouThresh)) {
      kept.push(det);
    }
  }
  return { detections: kept, maxConfidence };
}

/** Backwards-compatible wrapper returning only the accepted detections. */
export function parseYoloDetections(
  outputData: Float32Array,
  meta: Pick<LetterboxMeta, 'scale' | 'dx' | 'dy' | 'origW' | 'origH'>,
  options?: {
    confidenceThreshold?: number;
    iouThreshold?: number;
    numClasses?: number;
    numAnchors?: number;
  },
): YoloDetection[] {
  return parseYoloDetectionsWithStats(outputData, meta, options).detections;
}

/** Pick the detection that best represents the main note in a single-note photo. */
export function pickBestYoloDetection(detections: YoloDetection[]): YoloDetection | null {
  let best: YoloDetection | null = null;
  let bestScore = -1;
  for (const det of detections) {
    const area = Math.max(0.0001, det.box.w * det.box.h);
    // Confidence alone can favour a small false positive; weight by footprint.
    const score = det.confidence * Math.sqrt(area);
    if (score > bestScore) {
      best = det;
      bestScore = score;
    }
  }
  return best;
}

export function yoloDetectionToClassification(det: YoloDetection): Classification {
  return {
    id: det.id,
    confidence: det.confidence,
    probabilities: det.probabilities,
    source: 'model',
    engine: 'yolo',
    note: `YOLOv8n ONNX — ${det.label}. النسب درجات ثقة نسبية للنموذج وليست إثباتًا للأصالة.`,
  };
}

async function getYoloSession(): Promise<import('onnxruntime-web').InferenceSession | null> {
  if (typeof window === 'undefined') return null;
  if (!ortSessionPromise) {
    ortSessionPromise = (async () => {
      try {
        lastYoloError = '';
        const ort = await import('onnxruntime-web/wasm');

        // Vercel does not send COOP/COEP headers, so SharedArrayBuffer is not
        // available. Single-threaded WASM keeps onnxruntime-web working there
        // and on Android Chrome, where a threaded/SharedArrayBuffer build would
        // reject session creation.
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.simd = true;
        ort.env.wasm.proxy = false;
        // Vite refuses to dynamically import `.mjs` files that live in
        // `public/` (the error is "This file is in /public ... should not be
        // imported from source code"). During dev we therefore let Vite serve
        // the same WASM artifacts from node_modules; production uses the
        // copied `public/ort/` files, which Vercel serves as static assets.
        const wasmBase = import.meta.env.DEV
          ? '/node_modules/onnxruntime-web/dist/'
          : '/ort/';
        // Pin both filenames explicitly instead of passing a bare prefix. This
        // guarantees the WASM-only, non-JSEP build is requested, so Android
        // Chrome never probes for `*.jsep.*` / `*.asyncify.*` files that are
        // not deployed and would otherwise abort the session silently.
        ort.env.wasm.wasmPaths = {
          mjs: `${wasmBase}ort-wasm-simd-threaded.mjs`,
          wasm: `${wasmBase}ort-wasm-simd-threaded.wasm`,
        };

        // Fetch once and pass the bytes to ORT. This avoids a separate HEAD
        // request (some static hosts reject HEAD) and avoids a double download.
        const res = await fetch(YOLO_MODEL_URL);
        const contentType = res.headers.get('content-type') ?? '';
        if (!res.ok || contentType.includes('text/html')) {
          lastYoloError = `YOLO ONNX HTTP ${res.status} (${contentType || 'missing'})`;
          console.error(`[yoloOnnxDetector] ${lastYoloError} at ${YOLO_MODEL_URL}`);
          return null;
        }
        const modelBuffer = await res.arrayBuffer();
        if (modelBuffer.byteLength < 1024) {
          lastYoloError = 'YOLO ONNX model file is empty or truncated';
          console.error(`[yoloOnnxDetector] ${lastYoloError}: ${modelBuffer.byteLength} bytes`);
          return null;
        }

        return await ort.InferenceSession.create(modelBuffer, {
          executionProviders: ['wasm'],
        });
      } catch (err) {
        lastYoloError = err instanceof Error ? err.message : String(err);
        console.error('[yoloOnnxDetector] Failed to initialize YOLO ONNX session:', err);
        ortSessionPromise = undefined;
        return null;
      }
    })();
  }
  const session = await ortSessionPromise;
  if (!session) ortSessionPromise = undefined;
  return session;
}

export async function detectBanknotesWithYolo(
  canvas: HTMLCanvasElement,
  options?: { confidenceThreshold?: number; iouThreshold?: number },
): Promise<YoloDetectionResult> {
  const meta = preprocessYoloLetterbox(canvas, YOLO_INPUT_SIZE);
  if (!meta) {
    return { detections: [], available: false, maxConfidence: 0, error: 'Invalid canvas for YOLO preprocessing' };
  }

  const session = await getYoloSession();
  if (!session) {
    return {
      detections: [],
      available: false,
      maxConfidence: 0,
      ...(lastYoloError ? { error: lastYoloError } : {}),
    };
  }

  try {
    const ort = await import('onnxruntime-web/wasm');
    const inputName = session.inputNames[0] ?? 'images';
    const inputTensor = new ort.Tensor('float32', meta.tensorData, [
      1,
      3,
      YOLO_INPUT_SIZE,
      YOLO_INPUT_SIZE,
    ]);
    const outputs = await session.run({ [inputName]: inputTensor });
    const outputName = session.outputNames[0] ?? Object.keys(outputs)[0];
    const outputTensor = outputName ? outputs[outputName] : undefined;
    if (!outputTensor || !(outputTensor.data instanceof Float32Array)) {
      return {
        detections: [],
        available: true,
        maxConfidence: 0,
        error: 'Empty YOLO output tensor',
      };
    }

    const parsed = parseYoloDetectionsWithStats(outputTensor.data, meta, options);
    return { detections: parsed.detections, available: true, maxConfidence: parsed.maxConfidence };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[yoloOnnxDetector] YOLO inference failed:', err);
    return { detections: [], available: false, maxConfidence: 0, error: msg };
  }
}
