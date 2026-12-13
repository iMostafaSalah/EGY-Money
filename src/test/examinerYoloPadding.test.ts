import { describe, expect, it, vi } from 'vitest';
import {
  classifyBanknoteWithYolo,
  computePaddedContextLayout,
  type ExaminerYoloRuntime,
} from '@/services/multiBanknoteDetector';
import type { YoloDetection, YoloDetectionResult } from '@/services/yoloOnnxDetector';

function stubCanvas(width: number, height: number): HTMLCanvasElement {
  return { width, height } as HTMLCanvasElement;
}

function detection(overrides: Partial<YoloDetection> = {}): YoloDetection {
  return {
    classId: 6,
    id: '100-paper',
    label: '100 جنيه (ورقي)',
    egpValue: 100,
    material: 'ورقي',
    confidence: 0.91,
    box: { x: 0.2, y: 0.2, w: 0.6, h: 0.6 },
    probabilities: [{ id: '100-paper', score: 0.91 }],
    ...overrides,
  };
}

function emptyResult(maxConfidence = 0.001): YoloDetectionResult {
  return { detections: [], available: true, maxConfidence };
}

interface Harness {
  runtime: ExaminerYoloRuntime;
  events: string[];
  pad: ReturnType<typeof vi.fn>;
  rotate: ReturnType<typeof vi.fn>;
  centralCrop: ReturnType<typeof vi.fn>;
  detect: ReturnType<typeof vi.fn>;
}

const source = stubCanvas(768, 366);
const padded = stubCanvas(1280, 610);
const central = stubCanvas(576, 274);

function makeHarness(
  events: string[],
  detectResult: (canvas: HTMLCanvasElement) => YoloDetectionResult,
  options: { padResult?: HTMLCanvasElement | null } = {},
): Harness {
  const tags = new WeakMap<HTMLCanvasElement, string>();
  tags.set(source, 'full');
  tags.set(padded, 'padded');
  tags.set(central, 'central');
  const tagOf = (canvas: HTMLCanvasElement): string => tags.get(canvas) ?? 'untagged';

  const pad = vi.fn((): HTMLCanvasElement | null => {
    events.push('pad');
    return options.padResult === undefined ? padded : options.padResult;
  });

  const rotate = vi.fn((canvas: HTMLCanvasElement, angle: number): HTMLCanvasElement => {
    const tag = `${tagOf(canvas)}@${angle}`;
    events.push(`rotate:${tagOf(canvas)}:${angle}`);
    const rotated =
      angle % 180 === 0
        ? stubCanvas(canvas.width, canvas.height)
        : stubCanvas(canvas.height, canvas.width);
    tags.set(rotated, tag);
    return rotated;
  });

  const centralCrop = vi.fn((): HTMLCanvasElement => {
    events.push('centralCrop');
    return central;
  });

  const detect = vi.fn(async (canvas: HTMLCanvasElement): Promise<YoloDetectionResult> => {
    events.push(`detect:${tagOf(canvas)}`);
    return detectResult(canvas);
  });

  return {
    runtime: { detect, rotate, centralCrop, paddedContext: pad },
    events,
    pad,
    rotate,
    centralCrop,
    detect,
  };
}

describe('computePaddedContextLayout', () => {
  it('centers an edge-to-edge 2.1:1 capture on a 60% neutral frame', () => {
    const layout = computePaddedContextLayout(768, 366);
    expect(layout).toEqual({
      canvasWidth: 1280,
      canvasHeight: 610,
      dx: 256,
      dy: 122,
      drawWidth: 768,
      drawHeight: 366,
    });

    expect(layout!.drawWidth / layout!.canvasWidth).toBeCloseTo(0.6, 2);
    expect(layout!.drawHeight / layout!.canvasHeight).toBeCloseTo(0.6, 2);
    expect(layout!.dx).toBeGreaterThan(0);
    expect(layout!.dy).toBeGreaterThan(0);
    expect(layout!.canvasWidth - layout!.dx - layout!.drawWidth).toBeGreaterThan(0);
    expect(layout!.canvasHeight - layout!.dy - layout!.drawHeight).toBeGreaterThan(0);
  });

  it('rejects invalid sizes and fill ratios that leave no border', () => {
    expect(computePaddedContextLayout(0, 366)).toBeNull();
    expect(computePaddedContextLayout(Number.NaN, 366)).toBeNull();
    expect(computePaddedContextLayout(767, 366, 1)).toBeNull();
    expect(computePaddedContextLayout(768, 366, 0)).toBeNull();
  });
});

describe('classifyBanknoteWithYolo padded-context retry', () => {
  it('retries a tightly cropped banknote with padding and accepts the padded hit', async () => {
    const events: string[] = [];
    const harness = makeHarness(events, (canvas) =>
      canvas === padded
        ? { detections: [detection()], available: true, maxConfidence: 0.55 }
        : emptyResult(0.004),
    );

    const result = await classifyBanknoteWithYolo(source, harness.runtime);

    expect(harness.pad).toHaveBeenCalledTimes(1);
    expect(harness.pad).toHaveBeenCalledWith(source);
    expect(events).toContain('detect:padded');
    expect(events.indexOf('detect:padded')).toBeGreaterThan(events.indexOf('detect:full'));
    expect(events.indexOf('detect:padded')).toBeGreaterThan(events.indexOf('rotate:full:270'));
    expect(harness.detect).toHaveBeenCalledTimes(5);
    expect(harness.centralCrop).not.toHaveBeenCalled();
    expect(result.engine).toBe('yolo');
    expect(result.id).toBe('100-paper');
    expect(result.confidence).toBeCloseTo(0.91, 3);
  });

  it('tries the padded rotations, then the central crop, then returns unrecognized when all fail', async () => {
    const events: string[] = [];
    const harness = makeHarness(events, () => emptyResult(0.002));

    const result = await classifyBanknoteWithYolo(source, harness.runtime);

    expect(harness.pad).toHaveBeenCalledTimes(1);
    for (const angle of [90, 180, 270]) {
      expect(harness.rotate).toHaveBeenCalledWith(padded, angle);
    }

    const paddedDetect = events.indexOf('detect:padded');
    const paddedRotations = events
      .map((event, index) => ({ event, index }))
      .filter(({ event }) => event.startsWith('detect:padded@'));
    expect(paddedRotations).toHaveLength(3);
    expect(paddedDetect).toBeLessThan(paddedRotations[0]!.index);
    expect(paddedRotations[2]!.index).toBeLessThan(events.indexOf('centralCrop'));
    expect(events.indexOf('centralCrop')).toBeLessThan(events.indexOf('detect:central'));

    expect(harness.centralCrop).toHaveBeenCalledTimes(1);
    expect(result.engine).toBe('yolo');
    expect(result.confidence).toBe(0);
    expect(result.fallbackReason).toBe('YOLO 0 detections (maxConf=0.002)');
  });

  it('skips the padded pass when a 2D context is unavailable', async () => {
    const events: string[] = [];
    const harness = makeHarness(events, () => emptyResult(0.002), { padResult: null });

    const result = await classifyBanknoteWithYolo(source, harness.runtime);

    expect(harness.pad).toHaveBeenCalledTimes(1);
    expect(events).not.toContain('detect:padded');
    expect(harness.centralCrop).toHaveBeenCalledTimes(1);
    expect(result.engine).toBe('yolo');
    expect(result.confidence).toBe(0);
  });
});