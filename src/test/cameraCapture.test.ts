import { describe, expect, it } from 'vitest';
import {
  BANKNOTE_CAPTURE_ASPECT,
  computeWideCaptureCrop,
} from '@/services/cameraCapture';
import { parseYoloDetectionsWithStats } from '@/services/yoloOnnxDetector';

const meta = { scale: 1, dx: 0, dy: 0, origW: 640, origH: 480 };
const NUM_CLASSES = 14;

function buildYoloOutput(numAnchors: number, anchor: number, classId: number, score: number) {
  const data = new Float32Array((4 + NUM_CLASSES) * numAnchors);
  data[anchor] = 320;
  data[numAnchors + anchor] = 240;
  data[2 * numAnchors + anchor] = 200;
  data[3 * numAnchors + anchor] = 100;
  data[(4 + classId) * numAnchors + anchor] = score;
  return data;
}

describe('computeWideCaptureCrop', () => {
  it('crops a 16:9 rear-camera frame to the 2.1:1 banknote window', () => {
    const crop = computeWideCaptureCrop(1920, 1080);
    expect(crop).not.toBeNull();
    expect(crop!.sw).toBe(1920);
    expect(crop!.sh).toBe(914);
    expect(crop!.sx).toBe(0);
    expect(crop!.sy).toBeGreaterThan(0);
    expect(crop!.sw / crop!.sh).toBeCloseTo(BANKNOTE_CAPTURE_ASPECT, 1);
  });

  it('keeps 640x480 mobile streams usable and centered', () => {
    const crop = computeWideCaptureCrop(640, 480);
    expect(crop).toEqual({ sx: 0, sy: 88, sw: 640, sh: 305 });
  });

  it('crops left and right when the camera stream is wider than 2.1:1', () => {
    const crop = computeWideCaptureCrop(2560, 720);
    expect(crop).toEqual({ sx: 524, sy: 0, sw: 1512, sh: 720 });
  });

  it('never returns a crop outside the source frame', () => {
    for (const [w, h] of [
      [1920, 1080],
      [1080, 1920],
      [640, 480],
      [2560, 720],
      [320, 240],
    ] as const) {
      const crop = computeWideCaptureCrop(w, h);
      expect(crop).not.toBeNull();
      expect(crop!.sx).toBeGreaterThanOrEqual(0);
      expect(crop!.sy).toBeGreaterThanOrEqual(0);
      expect(crop!.sx + crop!.sw).toBeLessThanOrEqual(w);
      expect(crop!.sy + crop!.sh).toBeLessThanOrEqual(h);
    }
  });

  it('rejects invalid dimensions', () => {
    expect(computeWideCaptureCrop(0, 0)).toBeNull();
    expect(computeWideCaptureCrop(Number.NaN, 480)).toBeNull();
  });
});

describe('parseYoloDetectionsWithStats', () => {
  it('reports the best raw score when nothing clears the examiner threshold', () => {
    const data = buildYoloOutput(3, 0, 6, 0.15);
    const result = parseYoloDetectionsWithStats(data, meta, {
      confidenceThreshold: 0.22,
      numAnchors: 3,
      numClasses: NUM_CLASSES,
    });
    expect(result.detections).toHaveLength(0);
    expect(result.maxConfidence).toBeCloseTo(0.15, 5);
  });

  it('accepts a detection at the lowered 0.22 examiner threshold', () => {
    const data = buildYoloOutput(3, 0, 6, 0.27);
    const result = parseYoloDetectionsWithStats(data, meta, {
      confidenceThreshold: 0.22,
      numAnchors: 3,
      numClasses: NUM_CLASSES,
    });
    expect(result.detections).toHaveLength(1);
    expect(result.detections[0]!.id).toBe('100-paper');
    expect(result.maxConfidence).toBeCloseTo(0.27, 5);
  });

  it('keeps the default threshold when no options are passed', () => {
    const data = buildYoloOutput(3, 0, 6, 0.27);
    const result = parseYoloDetectionsWithStats(data, meta, {
      numAnchors: 3,
      numClasses: NUM_CLASSES,
    });
    expect(result.detections).toHaveLength(0);
    expect(result.maxConfidence).toBeCloseTo(0.27, 5);
  });
});
