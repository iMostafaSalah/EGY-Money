/**
 * Auto-Scan stability controller.
 *
 * The camera UI samples an offscreen 2.1:1 crop every ~280 ms and feeds the
 * YOLO detections plus a cheap frame-quality measurement into
 * `evaluateAutoScanFrame`. Everything here is pure and DOM-free so the
 * stability rules can be unit tested without a camera or the ONNX runtime,
 * and so the capture handoff can reuse the same crop math as manual capture.
 *
 * Safety notes:
 * - A lock only decides *when* to press the shutter; it never claims the note
 *   is authentic. The parent still runs the normal evidence pipeline.
 * - Any denomination/class change, movement, disappearance, or quality drop
 *   resets the streak, so a shaky frame cannot accumulate toward a capture.
 */
import { BANKNOTE_CAPTURE_ASPECT } from './cameraCapture';

/** Sampling cadence for the live loop. Slow enough to stay cool on phones. */
export const AUTO_SCAN_INTERVAL_MS = 280;
/** The stability gate is stricter than the examiner (0.22) / audio (0.38) gates. */
export const AUTO_SCAN_CONFIDENCE = 0.6;
/** Lower gate for the live loop so weak candidates still show an amber hint + pill. */
export const AUTO_SCAN_DETECTION_CONFIDENCE = 0.3;
/** Consecutive-frame IoU required to consider the note stationary. */
export const AUTO_SCAN_IOU = 0.75;
/** Consecutive stable frames required before the shutter fires. */
export const AUTO_SCAN_REQUIRED_FRAMES = 3;
/** A note smaller than this share of the 2.1:1 frame is "too far" to capture. */
export const AUTO_SCAN_MIN_BOX_AREA = 0.05;
export const AUTO_SCAN_MIN_LUMINANCE = 35;
export const AUTO_SCAN_MAX_LUMINANCE = 240;
/** Laplacian variance below this reads as motion blur / misfocus. */
export const AUTO_SCAN_MIN_SHARPNESS = 45;
/**
 * Safety margin added around the YOLO box when auto-tightening the capture.
 * 12% keeps a natural border on all four edges, which the YOLO detector needs
 * (edge-to-edge crops look out of distribution and can score 0 detections).
 */
export const AUTO_SCAN_TIGHTEN_MARGIN = 0.12;

export type AutoScanPhase = 'searching' | 'aligning' | 'locked';

export type AutoScanReason =
  | 'noDetection'
  | 'lowConfidence'
  | 'tooSmall'
  | 'dark'
  | 'overexposed'
  | 'blurry'
  | 'stabilizing'
  | 'locked';

export interface AutoScanBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Structural subset of `YoloDetection`; keeps this module free of ONNX imports. */
export interface AutoScanDetectionLike {
  classId: number;
  egpValue: number;
  label?: string;
  confidence: number;
  box: AutoScanBox;
}

export interface AutoScanQuality {
  /** Mean luminance of the cropped frame (0..255). */
  luminance: number;
  /** Variance of the 4-neighbour Laplacian response (higher = sharper). */
  sharpness: number;
}

export interface AutoScanCandidate {
  classId: number;
  egpValue: number;
  label: string;
  confidence: number;
  box: AutoScanBox;
}

export interface AutoScanState {
  phase: AutoScanPhase;
  reason: AutoScanReason;
  hint: string;
  /** Stable consecutive frames for the current candidate. */
  streak: number;
  required: number;
  /** `streak / required`, clamped to 0..1 for a progress ring/bar. */
  progress: number;
  candidate: AutoScanCandidate | null;
  /** True only on the frame that completed the lock (used to fire capture once). */
  justLocked: boolean;
}

export interface AutoScanFrameInput {
  detections?: readonly AutoScanDetectionLike[];
  quality?: AutoScanQuality | null;
}

export interface AutoScanOptions {
  confidence?: number;
  iou?: number;
  requiredFrames?: number;
  minBoxArea?: number;
  minLuminance?: number;
  maxLuminance?: number;
  minSharpness?: number;
}

const HINTS: Record<AutoScanReason, string> = {
  noDetection: 'ضع العملة داخل الإطار...',
  lowConfidence: 'ثبّت يدك...',
  tooSmall: 'قرّب العملة قليلًا حتى تملأ الإطار',
  dark: 'حسّن الإضاءة — الإطار شديد الظلمة',
  overexposed: 'قلّل الانعكاس — الإضاءة ساطعة جدًا',
  blurry: 'ثبّت الكاميرا — الصورة غير واضحة',
  stabilizing: 'ثبّت يدك...',
  locked: 'تم التثبيت — جاري الالتقاط...',
};

export function createAutoScanState(required: number = AUTO_SCAN_REQUIRED_FRAMES): AutoScanState {
  return {
    phase: 'searching',
    reason: 'noDetection',
    hint: HINTS.noDetection,
    streak: 0,
    required,
    progress: 0,
    candidate: null,
    justLocked: false,
  };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function isUsableBox(box: AutoScanBox | null | undefined): box is AutoScanBox {
  return (
    !!box &&
    [box.x, box.y, box.w, box.h].every((value) => Number.isFinite(value)) &&
    box.w > 0 &&
    box.h > 0
  );
}

/** Intersection over union of two normalized boxes; 0 when either is invalid. */
export function computeBoxIoU(a: AutoScanBox, b: AutoScanBox): number {
  if (!isUsableBox(a) || !isUsableBox(b)) return 0;
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (!inter) return 0;
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Pick the note the user is most likely framing. Confidence alone can favour a
 * small false positive, so weight it by the detection footprint.
 */
export function pickPrimaryAutoScanDetection(
  detections: readonly AutoScanDetectionLike[],
): AutoScanDetectionLike | null {
  let best: AutoScanDetectionLike | null = null;
  let bestScore = -1;
  for (const det of detections) {
    if (!det || !isUsableBox(det.box)) continue;
    const area = Math.max(0.0001, det.box.w * det.box.h);
    const score = det.confidence * Math.sqrt(area);
    if (score > bestScore) {
      best = det;
      bestScore = score;
    }
  }
  return best;
}

interface PixelFrameLike {
  data: ArrayLike<number>;
  width: number;
  height: number;
}

/**
 * Fast frame-quality gate: mean luminance plus Laplacian variance (the same
 * sharpness idea the evidence pipeline uses, just on the small live frame).
 * Accepts RGBA data with 4 bytes per pixel; returns zeros for unusable input.
 */
export function measureFrameQuality(frame: PixelFrameLike): AutoScanQuality {
  const width = Math.floor(frame?.width ?? 0);
  const height = Math.floor(frame?.height ?? 0);
  const data = frame?.data;
  if (!data || width < 4 || height < 4 || data.length < width * height * 4) {
    return { luminance: 0, sharpness: 0 };
  }

  const gray = new Float32Array(width * height);
  let sum = 0;
  for (let i = 0; i < gray.length; i++) {
    const p = i * 4;
    const value =
      0.299 * (data[p] ?? 0) + 0.587 * (data[p + 1] ?? 0) + 0.114 * (data[p + 2] ?? 0);
    gray[i] = value;
    sum += value;
  }
  const luminance = sum / gray.length;

  let lapSum = 0;
  let lapSqSum = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const i = row + x;
      const lap =
        4 * (gray[i] ?? 0) -
        (gray[i - 1] ?? 0) -
        (gray[i + 1] ?? 0) -
        (gray[i - width] ?? 0) -
        (gray[i + width] ?? 0);
      lapSum += lap;
      lapSqSum += lap * lap;
      count++;
    }
  }
  if (!count) return { luminance, sharpness: 0 };
  const mean = lapSum / count;
  const sharpness = Math.max(0, lapSqSum / count - mean * mean);
  return { luminance, sharpness };
}

function isQualityAcceptable(
  quality: AutoScanQuality,
  options: AutoScanOptions,
): 'dark' | 'overexposed' | 'blurry' | null {
  const minLuminance = options.minLuminance ?? AUTO_SCAN_MIN_LUMINANCE;
  const maxLuminance = options.maxLuminance ?? AUTO_SCAN_MAX_LUMINANCE;
  const minSharpness = options.minSharpness ?? AUTO_SCAN_MIN_SHARPNESS;
  if (!Number.isFinite(quality.luminance) || quality.luminance < minLuminance) return 'dark';
  if (quality.luminance > maxLuminance) return 'overexposed';
  if (!Number.isFinite(quality.sharpness) || quality.sharpness < minSharpness) return 'blurry';
  return null;
}

function toCandidate(det: AutoScanDetectionLike): AutoScanCandidate {
  return {
    classId: det.classId,
    egpValue: det.egpValue,
    label: det.label ?? `${det.egpValue} جنيه`,
    confidence: clamp01(det.confidence),
    box: { x: det.box.x, y: det.box.y, w: det.box.w, h: det.box.h },
  };
}

function aligning(
  state: AutoScanState,
  reason: Exclude<AutoScanReason, 'noDetection' | 'locked'>,
  candidate: AutoScanCandidate | null,
  streak = 0,
): AutoScanState {
  return {
    ...state,
    phase: 'aligning',
    reason,
    hint: HINTS[reason],
    streak,
    progress: clamp01(streak / state.required),
    candidate,
    justLocked: false,
  };
}

/**
 * Fold one frame into the auto-scan state.
 *
 * Order matters: quality and framing gates reset the streak before stability
 * is considered, and a lock is only reported (`justLocked`) on the frame that
 * actually reaches `requiredFrames`.
 */
export function evaluateAutoScanFrame(
  state: AutoScanState,
  frame: AutoScanFrameInput,
  options: AutoScanOptions = {},
): AutoScanState {
  const required = Math.max(1, Math.floor(options.requiredFrames ?? state.required));
  const confidenceGate = options.confidence ?? AUTO_SCAN_CONFIDENCE;
  const iouGate = options.iou ?? AUTO_SCAN_IOU;
  const minArea = options.minBoxArea ?? AUTO_SCAN_MIN_BOX_AREA;

  const primary = pickPrimaryAutoScanDetection(frame.detections ?? []);
  if (!primary) {
    return {
      ...state,
      phase: 'searching',
      reason: 'noDetection',
      hint: HINTS.noDetection,
      streak: 0,
      required,
      progress: 0,
      candidate: null,
      justLocked: false,
    };
  }

  const candidate = toCandidate(primary);
  const quality = frame.quality ?? null;

  if (quality) {
    const rejection = isQualityAcceptable(quality, options);
    if (rejection) return aligning(state, rejection, candidate);
  }

  if (!Number.isFinite(primary.confidence) || primary.confidence < confidenceGate) {
    return aligning(state, 'lowConfidence', candidate);
  }

  const area = primary.box.w * primary.box.h;
  if (area < minArea) return aligning(state, 'tooSmall', candidate);

  const previous = state.candidate;
  const sameTarget =
    !!previous && previous.classId === primary.classId && previous.egpValue === primary.egpValue;
  const iou = previous ? computeBoxIoU(previous.box, primary.box) : 0;
  const continuous = sameTarget && iou >= iouGate;
  const streak = continuous ? state.streak + 1 : 1;

  if (streak >= required) {
    return {
      ...state,
      phase: 'locked',
      reason: 'locked',
      hint: HINTS.locked,
      streak,
      required,
      progress: 1,
      candidate,
      justLocked: state.phase !== 'locked',
    };
  }

  return aligning(state, 'stabilizing', candidate, streak);
}

/**
 * Normalized 2.1:1 crop that frames the detected note with a safety margin.
 * Returns `null` when tightening would clip the frame edges, when the note
 * already fills the frame (no real improvement), or when the box is invalid.
 */
export function computeAutoTightenRegion(
  box: AutoScanBox,
  options: { aspect?: number; margin?: number; maxFill?: number } = {},
): AutoScanBox | null {
  if (!isUsableBox(box)) return null;
  const aspect = options.aspect ?? BANKNOTE_CAPTURE_ASPECT;
  const margin = Math.max(0, options.margin ?? AUTO_SCAN_TIGHTEN_MARGIN);
  const maxFill = options.maxFill ?? 0.98;
  if (!Number.isFinite(aspect) || aspect <= 0) return null;

  // Clamp the source box into the frame before expanding it.
  const x = clamp01(box.x);
  const y = clamp01(box.y);
  const w = Math.min(clamp01(box.w), 1 - x);
  const h = Math.min(clamp01(box.h), 1 - y);
  if (w <= 0 || h <= 0) return null;

  const cx = x + w / 2;
  const cy = y + h / 2;
  let targetW = w * (1 + margin * 2);
  let targetH = h * (1 + margin * 2);
  if (targetW / targetH > aspect) targetH = targetW / aspect;
  else targetW = targetH * aspect;

  if (targetW >= maxFill || targetH >= maxFill) return null;

  const nx = cx - targetW / 2;
  const ny = cy - targetH / 2;
  if (nx < 0 || ny < 0 || nx + targetW > 1 || ny + targetH > 1) return null;

  return { x: nx, y: ny, w: targetW, h: targetH };
}

/** Live pill text, e.g. `200 جنيه • 92%`. */
export function formatAutoScanBadge(candidate: AutoScanCandidate | null): string {
  if (!candidate) return '';
  const percent = Math.round(clamp01(candidate.confidence) * 100);
  return `${candidate.egpValue} جنيه • ${percent}%`;
}
