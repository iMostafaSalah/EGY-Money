import { describe, expect, it } from 'vitest';
import {
  AUTO_SCAN_CONFIDENCE,
  AUTO_SCAN_INTERVAL_MS,
  AUTO_SCAN_IOU,
  AUTO_SCAN_MIN_SHARPNESS,
  AUTO_SCAN_REQUIRED_FRAMES,
  computeAutoTightenRegion,
  computeBoxIoU,
  createAutoScanState,
  evaluateAutoScanFrame,
  formatAutoScanBadge,
  measureFrameQuality,
  pickPrimaryAutoScanDetection,
  type AutoScanDetectionLike,
  type AutoScanFrameInput,
  type AutoScanQuality,
  type AutoScanState,
} from '@/services/autoScanController';

const GOOD_QUALITY: AutoScanQuality = { luminance: 128, sharpness: 600 };

function detection(overrides: Partial<AutoScanDetectionLike> = {}): AutoScanDetectionLike {
  return {
    classId: 8,
    egpValue: 200,
    label: '200 جنيه (ورقي)',
    confidence: 0.92,
    box: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
    ...overrides,
  };
}

function frame(
  detections: AutoScanDetectionLike[],
  quality: AutoScanQuality | null = GOOD_QUALITY,
): AutoScanFrameInput {
  return { detections, quality };
}

/** Fold a sequence of frames through the reducer, the way the camera loop does. */
function fold(frames: AutoScanFrameInput[]): AutoScanState[] {
  let state = createAutoScanState();
  return frames.map((input) => {
    state = evaluateAutoScanFrame(state, input);
    return state;
  });
}

function grayFrame(
  width: number,
  height: number,
  value: (x: number, y: number) => number,
): { data: Uint8ClampedArray; width: number; height: number } {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const v = value(x, y);
      data[p] = v;
      data[p + 1] = v;
      data[p + 2] = v;
      data[p + 3] = 255;
    }
  }
  return { data, width, height };
}

describe('autoScanController constants', () => {
  it('samples at a phone-friendly cadence and requires three stable frames', () => {
    expect(AUTO_SCAN_INTERVAL_MS).toBe(280);
    expect(AUTO_SCAN_REQUIRED_FRAMES).toBe(3);
    expect(AUTO_SCAN_CONFIDENCE).toBe(0.6);
    expect(AUTO_SCAN_IOU).toBe(0.75);
  });
});

describe('measureFrameQuality', () => {
  it('measures luminance and Laplacian variance of a textured frame', () => {
    const textured = grayFrame(16, 16, (x, y) => ((x + y) % 2 === 0 ? 0 : 255));
    const quality = measureFrameQuality(textured);
    expect(quality.luminance).toBeCloseTo(127.5, 1);
    expect(quality.sharpness).toBeGreaterThan(AUTO_SCAN_MIN_SHARPNESS);
  });

  it('reports near-zero sharpness for a flat frame', () => {
    const flat = grayFrame(16, 16, () => 128);
    const quality = measureFrameQuality(flat);
    expect(quality.luminance).toBeCloseTo(128, 1);
    expect(quality.sharpness).toBeCloseTo(0, 5);
  });

  it('keeps the luminance of a dark but textured frame low', () => {
    const dark = grayFrame(16, 16, (x, y) => ((x + y) % 2 === 0 ? 0 : 20));
    const quality = measureFrameQuality(dark);
    expect(quality.luminance).toBeLessThan(35);
    expect(quality.sharpness).toBeGreaterThan(0);
  });

  it('returns zeros for unusable pixel buffers', () => {
    expect(measureFrameQuality({ data: new Uint8ClampedArray(0), width: 0, height: 0 })).toEqual({
      luminance: 0,
      sharpness: 0,
    });
    expect(
      measureFrameQuality({ data: new Uint8ClampedArray(8), width: 10, height: 10 }),
    ).toEqual({ luminance: 0, sharpness: 0 });
  });
});

describe('evaluateAutoScanFrame', () => {
  it('locks after the third consecutive stable frame', () => {
    const states = fold([frame([detection()]), frame([detection()]), frame([detection()])]);

    expect(states[0]!.phase).toBe('aligning');
    expect(states[0]!.reason).toBe('stabilizing');
    expect(states[0]!.streak).toBe(1);
    expect(states[0]!.progress).toBeCloseTo(1 / 3, 5);
    expect(states[0]!.justLocked).toBe(false);

    expect(states[1]!.streak).toBe(2);
    expect(states[1]!.progress).toBeCloseTo(2 / 3, 5);

    expect(states[2]!.phase).toBe('locked');
    expect(states[2]!.reason).toBe('locked');
    expect(states[2]!.streak).toBe(3);
    expect(states[2]!.progress).toBe(1);
    expect(states[2]!.justLocked).toBe(true);
    expect(states[2]!.hint).toContain('تم التثبيت');
    expect(states[2]!.candidate).not.toBeNull();
  });

  it('does not report a repeated lock on later frames', () => {
    const states = fold([
      frame([detection()]),
      frame([detection()]),
      frame([detection()]),
      frame([detection()]),
    ]);
    expect(states[3]!.phase).toBe('locked');
    expect(states[3]!.justLocked).toBe(false);
    expect(states[3]!.progress).toBe(1);
  });

  it('starts in the neutral searching state with Arabic guidance', () => {
    const state = evaluateAutoScanFrame(createAutoScanState(), frame([]));
    expect(state.phase).toBe('searching');
    expect(state.reason).toBe('noDetection');
    expect(state.streak).toBe(0);
    expect(state.progress).toBe(0);
    expect(state.candidate).toBeNull();
    expect(state.hint).toContain('ضع العملة');
  });

  it('resets the streak when the denomination changes', () => {
    const states = fold([
      frame([detection()]),
      frame([detection()]),
      frame([detection({ classId: 6, egpValue: 100, label: '100 جنيه (ورقي)' })]),
    ]);
    expect(states[2]!.phase).toBe('aligning');
    expect(states[2]!.streak).toBe(1);
    expect(states[2]!.justLocked).toBe(false);
    expect(states[2]!.candidate?.egpValue).toBe(100);
  });

  it('resets the streak when only the class id changes (front/back swap)', () => {
    const states = fold([
      frame([detection({ classId: 6, egpValue: 100 })]),
      frame([detection({ classId: 6, egpValue: 100 })]),
      frame([detection({ classId: 13, egpValue: 100 })]),
    ]);
    expect(states[2]!.phase).toBe('aligning');
    expect(states[2]!.streak).toBe(1);
  });

  it('resets the streak when the note moves between frames', () => {
    const moved = detection({ box: { x: 0.45, y: 0.25, w: 0.5, h: 0.5 } });
    const states = fold([frame([detection()]), frame([detection()]), frame([moved])]);
    expect(states[2]!.streak).toBe(1);
    expect(states[2]!.phase).toBe('aligning');
  });

  it('keeps the streak for tiny jitter above the IoU gate', () => {
    const jitter = detection({ box: { x: 0.26, y: 0.25, w: 0.5, h: 0.5 } });
    expect(computeBoxIoU(detection().box, jitter.box)).toBeGreaterThan(AUTO_SCAN_IOU);
    const states = fold([frame([detection()]), frame([detection()]), frame([jitter])]);
    expect(states[2]!.phase).toBe('locked');
    expect(states[2]!.streak).toBe(3);
  });

  it('resets the streak when the note disappears', () => {
    const states = fold([frame([detection()]), frame([detection()]), frame([])]);
    expect(states[2]!.phase).toBe('searching');
    expect(states[2]!.streak).toBe(0);
    expect(states[2]!.candidate).toBeNull();
  });

  it('rejects a dark frame even when the model is confident', () => {
    const state = evaluateAutoScanFrame(
      createAutoScanState(),
      frame([detection()], { luminance: 12, sharpness: 900 }),
    );
    expect(state.phase).toBe('aligning');
    expect(state.reason).toBe('dark');
    expect(state.streak).toBe(0);
    expect(state.candidate?.egpValue).toBe(200);
    expect(state.hint).toContain('الإضاءة');
  });

  it('rejects a blown-out frame', () => {
    const state = evaluateAutoScanFrame(
      createAutoScanState(),
      frame([detection()], { luminance: 250, sharpness: 900 }),
    );
    expect(state.reason).toBe('overexposed');
    expect(state.streak).toBe(0);
  });

  it('rejects a blurry frame with acceptable luminance', () => {
    const state = evaluateAutoScanFrame(
      createAutoScanState(),
      frame([detection()], { luminance: 128, sharpness: 5 }),
    );
    expect(state.reason).toBe('blurry');
    expect(state.streak).toBe(0);
  });

  it('skips the quality gate when no quality measurement is supplied', () => {
    const state = evaluateAutoScanFrame(createAutoScanState(), frame([detection()], null));
    expect(state.phase).toBe('aligning');
    expect(state.reason).toBe('stabilizing');
    expect(state.streak).toBe(1);
  });

  it('asks for alignment when confidence is below the lock gate', () => {
    const state = evaluateAutoScanFrame(createAutoScanState(), frame([detection({ confidence: 0.45 })]));
    expect(state.reason).toBe('lowConfidence');
    expect(state.streak).toBe(0);
    expect(state.progress).toBe(0);
  });

  it('asks the user to move closer when the note is too small', () => {
    const far = detection({ box: { x: 0.45, y: 0.45, w: 0.1, h: 0.1 } });
    const state = evaluateAutoScanFrame(createAutoScanState(), frame([far]));
    expect(state.reason).toBe('tooSmall');
    expect(state.streak).toBe(0);
    expect(state.hint).toContain('قرّب');
  });

  it('accepts a box that exactly meets the minimum footprint', () => {
    const edge = detection({ box: { x: 0.4, y: 0.4, w: 0.1, h: 0.5 } });
    const state = evaluateAutoScanFrame(createAutoScanState(), frame([edge]));
    expect(state.reason).toBe('stabilizing');
    expect(state.streak).toBe(1);
  });

  it('prefers the larger note over a smaller high-confidence false positive', () => {
    const big = detection({ confidence: 0.65, box: { x: 0.2, y: 0.2, w: 0.5, h: 0.5 } });
    const small = detection({ confidence: 0.99, box: { x: 0.02, y: 0.02, w: 0.08, h: 0.08 } });
    expect(pickPrimaryAutoScanDetection([small, big])?.confidence).toBe(0.65);
  });
});

describe('computeBoxIoU', () => {
  it('returns 1 for identical boxes and 0 for disjoint boxes', () => {
    expect(computeBoxIoU(detection().box, detection().box)).toBeCloseTo(1, 6);
    expect(
      computeBoxIoU({ x: 0, y: 0, w: 0.2, h: 0.2 }, { x: 0.8, y: 0.8, w: 0.2, h: 0.2 }),
    ).toBe(0);
  });

  it('returns 0 for invalid boxes', () => {
    expect(computeBoxIoU({ x: 0, y: 0, w: 0, h: 0 }, detection().box)).toBe(0);
    expect(computeBoxIoU({ x: Number.NaN, y: 0, w: 0.2, h: 0.2 }, detection().box)).toBe(0);
  });
});

describe('computeAutoTightenRegion', () => {
  it('expands the YOLO box to a 2.1:1 region with a 12% margin', () => {
    const region = computeAutoTightenRegion({ x: 0.3, y: 0.3, w: 0.4, h: 0.19 });
    expect(region).not.toBeNull();
    expect(region!.w / region!.h).toBeCloseTo(2.1, 2);
    // 0.4 * (1 + 2 * 0.12) = 0.496 — the note keeps a natural border.
    expect(region!.w).toBeCloseTo(0.496, 3);
    expect(region!.w).toBeGreaterThan(0.4);
    expect(region!.x).toBeGreaterThanOrEqual(0);
    expect(region!.y).toBeGreaterThanOrEqual(0);
    expect(region!.x + region!.w).toBeLessThanOrEqual(1);
    expect(region!.y + region!.h).toBeLessThanOrEqual(1);
  });

  it('refuses to clip the frame edges', () => {
    expect(computeAutoTightenRegion({ x: 0, y: 0, w: 0.5, h: 0.5 })).toBeNull();
    expect(computeAutoTightenRegion({ x: 0.9, y: 0.4, w: 0.1, h: 0.2 })).toBeNull();
  });

  it('refuses a region that is already the full frame', () => {
    expect(computeAutoTightenRegion({ x: 0.02, y: 0.02, w: 0.96, h: 0.6 })).toBeNull();
  });

  it('rejects invalid boxes', () => {
    expect(computeAutoTightenRegion({ x: 0, y: 0, w: 0, h: 0 })).toBeNull();
  });
});

describe('formatAutoScanBadge', () => {
  it('formats the live denomination pill', () => {
    expect(
      formatAutoScanBadge({
        classId: 8,
        egpValue: 200,
        label: '200 جنيه (ورقي)',
        confidence: 0.923,
        box: detection().box,
      }),
    ).toBe('200 جنيه • 92%');
  });

  it('returns an empty string without a candidate', () => {
    expect(formatAutoScanBadge(null)).toBe('');
  });
});
