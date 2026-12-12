import { normalizePrefixInput } from '@/data/banknoteCatalog';

export interface SerialOcrResult {
  prefix: string;
  serialNumber: string;
  rawText: string;
  confidence: number;
  ocrUsed: boolean;
}

const ARABIC_TO_LATIN_DIGITS: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
};

const LATIN_TO_ARABIC_LETTER: Record<string, string> = {
  G: 'غ',
  L: 'ل',
  K: 'ك',
  F: 'ف',
  D: 'د',
  M: 'م',
  T: 'ط',
  H: 'هـ',
  N: 'ن',
  Y: 'ى',
  I: 'ى',
};

const EXPECTED_LETTER_BY_ID: Record<string, string> = {
  '0.5-paper': 'غ',
  '1-paper': 'ل',
  '5-paper': 'ك',
  '10-paper': 'ف',
  '10-polymer': 'د',
  '20-paper': 'م',
  '20-polymer': 'ط',
  '50-paper': 'هـ',
  '100-paper': 'ن',
  '200-paper': 'ى',
};

export function getSerialRoisForDenomination(banknoteId?: string): { x: number; y: number; w: number; h: number }[] {
  if (banknoteId === '200-paper') {
    return [
      { x: 0.25, y: 0.04, w: 0.43, h: 0.24 }, // Top-center
      { x: 0.03, y: 0.34, w: 0.40, h: 0.30 }, // Middle-left above Governor signature
      { x: 0.58, y: 0.70, w: 0.39, h: 0.25 }, // Bottom-right
    ];
  }
  if (banknoteId === '100-paper' || banknoteId === '50-paper') {
    return [
      { x: 0.03, y: 0.05, w: 0.38, h: 0.25 }, // Top-left
      { x: 0.60, y: 0.70, w: 0.37, h: 0.25 }, // Bottom-right
      { x: 0.28, y: 0.04, w: 0.42, h: 0.24 }, // Top-center
    ];
  }
  return [
    { x: 0.03, y: 0.05, w: 0.36, h: 0.24 }, // Top-left
    { x: 0.60, y: 0.72, w: 0.37, h: 0.24 }, // Bottom-right
    { x: 0.60, y: 0.05, w: 0.37, h: 0.24 }, // Top-right
  ];
}

function ensureLandscapeCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  if (source.width >= source.height) return source;
  try {
    const rotated = document.createElement('canvas');
    rotated.width = source.height;
    rotated.height = source.width;
    const ctx = rotated.getContext('2d');
    if (!ctx) return source;
    ctx.translate(rotated.width / 2, rotated.height / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.drawImage(source, -source.width / 2, -source.height / 2);
    return rotated;
  } catch {
    return source;
  }
}

export function preprocessSerialRoi(
  source: HTMLCanvasElement,
  roi: { x: number; y: number; w: number; h: number },
): HTMLCanvasElement | null {
  try {
    const oriented = ensureLandscapeCanvas(source);
    const sx = Math.max(0, Math.floor(oriented.width * roi.x));
    const sy = Math.max(0, Math.floor(oriented.height * roi.y));
    const sw = Math.max(16, Math.min(oriented.width - sx, Math.floor(oriented.width * roi.w)));
    const sh = Math.max(16, Math.min(oriented.height - sy, Math.floor(oriented.height * roi.h)));

    const scale = roi.w >= 0.9 ? 1 : 2;
    const out = document.createElement('canvas');
    out.width = sw * scale;
    out.height = sh * scale;
    const ctx = out.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(oriented, sx, sy, sw, sh, 0, 0, out.width, out.height);
    const img = ctx.getImageData(0, 0, out.width, out.height);
    const d = img.data;

    // Grayscale + contrast stretching + adaptive mean thresholding
    const gray = new Uint8Array(out.width * out.height);
    let minL = 255, maxL = 0;
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      const lum = Math.round(0.299 * (d[i] ?? 0) + 0.587 * (d[i + 1] ?? 0) + 0.114 * (d[i + 2] ?? 0));
      gray[p] = lum;
      if (lum < minL) minL = lum;
      if (lum > maxL) maxL = lum;
    }
    const span = Math.max(1, maxL - minL);
    let sum = 0;
    for (let p = 0; p < gray.length; p++) {
      const stretched = Math.round((((gray[p] ?? 0) - minL) / span) * 255);
      gray[p] = stretched;
      sum += stretched;
    }
    const mean = sum / Math.max(1, gray.length);
    const threshold = Math.max(55, Math.min(180, mean * 0.76));

    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      const bin = (gray[p] ?? 255) < threshold ? 0 : 255;
      d[i] = bin;
      d[i + 1] = bin;
      d[i + 2] = bin;
      d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return out;
  } catch {
    return null;
  }
}

export function parseSerialAndPrefixFromText(
  rawText: string,
  banknoteId?: string,
): { prefix: string; serialNumber: string } {
  const normalizedDigits = rawText
    .replace(/[٠-٩]/g, (ch) => ARABIC_TO_LATIN_DIGITS[ch] ?? ch)
    .replace(/[|]/g, '/');

  // Match Arabic prefix patterns: e.g. 526/ف, 17 / ى, ف/526
  const arMatch = normalizedDigits.match(/(\d{1,3})\s*[/\\-]\s*([غلكفدمطهـهنىي]+)/);
  if (arMatch) {
    const prefix = normalizePrefixInput(`${arMatch[1]}/${arMatch[2]}`);
    const serialMatch = normalizedDigits.match(/\b(\d{6,8})\b/);
    return { prefix, serialNumber: serialMatch?.[1] ?? '' };
  }

  const arRevMatch = normalizedDigits.match(/([غلكفدمطهـهنىي]+)\s*[/\\-]\s*(\d{1,3})/);
  if (arRevMatch) {
    const prefix = normalizePrefixInput(`${arRevMatch[2]}/${arRevMatch[1]}`);
    const serialMatch = normalizedDigits.match(/\b(\d{6,8})\b/);
    return { prefix, serialNumber: serialMatch?.[1] ?? '' };
  }

  // Match Latin transliterated prefixes: e.g. 526/F, 17/Y
  const latMatch = normalizedDigits.toUpperCase().match(/(\d{1,3})\s*[/\\-]\s*([GLKFDMTHNYI])\b/);
  if (latMatch) {
    const arLetter = LATIN_TO_ARABIC_LETTER[latMatch[2]!] ?? EXPECTED_LETTER_BY_ID[banknoteId ?? ''] ?? '';
    if (arLetter) {
      const prefix = normalizePrefixInput(`${latMatch[1]}/${arLetter}`);
      const serialMatch = normalizedDigits.match(/\b(\d{6,8})\b/);
      return { prefix, serialNumber: serialMatch?.[1] ?? '' };
    }
  }

  return { prefix: '', serialNumber: '' };
}

type TesseractWorker = import('tesseract.js').Worker;
let workerPromise: Promise<TesseractWorker | null> | undefined;

async function getOcrWorker(): Promise<TesseractWorker | null> {
  if (typeof window === 'undefined') return null;
  workerPromise ??= (async () => {
    try {
      const { createWorker } = await import('tesseract.js');
      const worker = await createWorker(['ara', 'eng']);
      return worker;
    } catch (err) {
      console.warn('Tesseract.js worker initialization failed:', err);
      workerPromise = undefined;
      return null;
    }
  })();
  const w = await workerPromise;
  if (!w) workerPromise = undefined;
  return w;
}

export async function terminateOcrWorker(): Promise<void> {
  if (!workerPromise) return;
  const current = workerPromise;
  workerPromise = undefined;
  try {
    const worker = await current;
    await worker?.terminate();
  } catch {
    // Ignore cleanup errors
  }
}

export async function extractSerialPrefixWithOcr(
  canvas: HTMLCanvasElement,
  banknoteId?: string,
): Promise<SerialOcrResult> {
  const worker = await getOcrWorker();
  if (!worker) {
    return { prefix: '', serialNumber: '', rawText: '', confidence: 0, ocrUsed: false };
  }

  // Denomination-specific serial number ROIs + full-note fallback
  const rois = [...getSerialRoisForDenomination(banknoteId), { x: 0, y: 0, w: 1, h: 1 }];

  let best: SerialOcrResult = { prefix: '', serialNumber: '', rawText: '', confidence: 0, ocrUsed: true };
  for (const roi of rois) {
    const roiCanvas = preprocessSerialRoi(canvas, roi);
    if (!roiCanvas) continue;
    try {
      const res = await worker.recognize(roiCanvas);
      const text = res.data.text ?? '';
      const conf = res.data.confidence ?? 0;
      const parsed = parseSerialAndPrefixFromText(text, banknoteId);
      if (parsed.prefix && (!best.prefix || conf > best.confidence)) {
        best = {
          prefix: parsed.prefix,
          serialNumber: parsed.serialNumber,
          rawText: text.trim(),
          confidence: conf,
          ocrUsed: true,
        };
        if (roi.w < 0.9 && conf >= 60) break;
      }
    } catch {
      // Continue trying remaining ROIs
    }
  }
  return best;
}

export async function extractDenominationTextWithOcr(
  canvas: HTMLCanvasElement,
): Promise<{ rawText: string; prefix: string }> {
  const worker = await getOcrWorker();
  if (!worker) return { rawText: '', prefix: '' };

  const rois = [
    { x: 0, y: 0, w: 1, h: 1 },
    { x: 0.02, y: 0.04, w: 0.42, h: 0.30 },
    { x: 0.56, y: 0.68, w: 0.42, h: 0.28 },
  ];
  const texts: string[] = [];
  let prefix = '';

  for (const roi of rois) {
    const roiCanvas = preprocessSerialRoi(canvas, roi);
    if (!roiCanvas) continue;
    try {
      const res = await worker.recognize(roiCanvas);
      const text = (res.data.text ?? '').trim();
      if (text) {
        texts.push(text);
        if (!prefix) {
          const parsed = parseSerialAndPrefixFromText(text);
          if (parsed.prefix) prefix = parsed.prefix;
        }
      }
    } catch {
      // Continue trying remaining ROIs
    }
  }

  return { rawText: texts.join(' '), prefix };
}
