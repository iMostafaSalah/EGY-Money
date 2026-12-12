import { banknotes } from '@/data/cbeDatabase';
import { lookupCatalogByPrefix } from '@/data/banknoteCatalog';
import { extractDenominationTextWithOcr, parseSerialAndPrefixFromText } from './serialOcr';
import type { Classification } from './tfjsClassifier';

const ARABIC_TO_LATIN: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
};

function toLatinDigits(text: string): string {
  return text.replace(/[٠-٩]/g, (d) => ARABIC_TO_LATIN[d] ?? d);
}

const KEYWORD_VALUE_PATTERNS: { value: number; pattern: RegExp }[] = [
  { value: 200, pattern: /(?:مائتا|مئتا|مائتان|مئتان|ميتين)/ },
  { value: 100, pattern: /(?:مائة|مئة|ميه)/ },
  { value: 50, pattern: /(?:خمسون|خمسين)/ },
  { value: 20, pattern: /(?:عشرون|عشرين)/ },
  { value: 10, pattern: /(?:عشرة|عشر(?:ة)?)/ },
  { value: 5, pattern: /(?:خمسة|خمس(?:ة)?)/ },
];

export interface ExtractedDenominationCues {
  detectedValues: number[];
  detectedPrefix: string;
  catalogIds: string[];
}

export function extractDenominationCuesFromText(
  rawText: string,
  explicitPrefix = '',
): ExtractedDenominationCues {
  const latin = toLatinDigits(rawText);
  const valueSet = new Set<number>();

  const numMatches = latin.matchAll(/(?:^|[^\d])(200|100|50|20|10|5)(?=$|[^\d])/g);
  for (const m of numMatches) {
    const val = Number(m[1]);
    if (val) valueSet.add(val);
  }

  for (const { value, pattern } of KEYWORD_VALUE_PATTERNS) {
    if (pattern.test(rawText)) {
      valueSet.add(value);
    }
  }

  const parsedPrefix = explicitPrefix || parseSerialAndPrefixFromText(rawText).prefix;
  const catalogIds = parsedPrefix
    ? Array.from(new Set(lookupCatalogByPrefix(parsedPrefix).map((e) => e.id)))
    : [];

  return {
    detectedValues: Array.from(valueSet),
    detectedPrefix: parsedPrefix,
    catalogIds,
  };
}

export function detectPolymerWindowCue(canvas: HTMLCanvasElement): boolean {
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx || canvas.width < 32 || canvas.height < 32) return false;
    const gw = 64;
    const gh = 32;
    const tmp = document.createElement('canvas');
    tmp.width = gw;
    tmp.height = gh;
    const tctx = tmp.getContext('2d');
    if (!tctx) return false;
    tctx.drawImage(canvas, 0, 0, gw, gh);
    const { data } = tctx.getImageData(0, 0, gw, gh);

    let windowPixels = 0;
    const sideTotal = gw * gh * 0.55;
    for (let y = 2; y < gh - 2; y++) {
      for (let x = 2; x < gw - 2; x++) {
        // Polymer windows sit in the left or right third of the note
        if (x > gw * 0.34 && x < gw * 0.66) continue;
        const i = (y * gw + x) * 4;
        const r = (data[i] ?? 0) / 255;
        const g = (data[i + 1] ?? 0) / 255;
        const b = (data[i + 2] ?? 0) / 255;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const sat = max ? (max - min) / max : 0;
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        if (luma > 0.84 && sat < 0.14) windowPixels++;
      }
    }
    const frac = windowPixels / Math.max(1, sideTotal);
    return frac >= 0.05 && frac <= 0.32;
  } catch {
    return false;
  }
}

export interface VisualCueInput {
  ocrText?: string;
  prefix?: string;
  hasPolymerWindow?: boolean;
}

export function fuseDenominationWithCues(
  tfjsResult: Classification,
  input: VisualCueInput,
): Classification {
  const cues = extractDenominationCuesFromText(input.ocrText ?? '', input.prefix ?? '');
  const hasPolymerWindow = Boolean(input.hasPolymerWindow);
  const hasStrongCue = cues.catalogIds.length > 0 || cues.detectedValues.length > 0;

  if (!hasStrongCue) return tfjsResult;

  const baseScores = new Map<string, number>();
  for (const b of banknotes) {
    const existing = tfjsResult.probabilities.find((p) => p.id === b.id)?.score ?? 0.02;
    baseScores.set(b.id, existing);
  }

  for (const b of banknotes) {
    let score = baseScores.get(b.id) ?? 0.02;
    if (cues.catalogIds.includes(b.id)) {
      score += 0.72;
    }
    if (cues.detectedValues.includes(b.value)) {
      score += b.value === 10 || b.value === 20 ? 0.36 : 0.48;
      if (hasPolymerWindow && (b.value === 10 || b.value === 20)) {
        score += b.substrate === 'polymer' ? 0.2 : -0.04;
      }
    }
    baseScores.set(b.id, Math.max(0.001, score));
  }

  const total = Array.from(baseScores.values()).reduce((a, b) => a + b, 0) || 1;
  const probabilities = Array.from(baseScores.entries())
    .map(([id, score]) => ({ id, score: score / total }))
    .sort((a, b) => b.score - a.score);

  const top = probabilities[0]!;
  const cueTags: string[] = [];
  if (cues.catalogIds.length > 0) cueTags.push(`البريفكس (${cues.detectedPrefix})`);
  if (cues.detectedValues.length > 0) cueTags.push(`رقم الفئة (${cues.detectedValues.join('/')})`);
  if (hasPolymerWindow) cueTags.push('نافذة البوليمر الشفافة');

  return {
    ...tfjsResult,
    id: top.id,
    confidence: Math.min(0.99, Math.max(top.score, cues.catalogIds.length ? 0.88 : 0.72)),
    probabilities,
    note: cueTags.length
      ? `${tfjsResult.note} • تأكيد من ${cueTags.join(' و')}`.trim()
      : tfjsResult.note,
  };
}

export async function refineDenominationWithVisualCues(
  canvas: HTMLCanvasElement,
  tfjsResult: Classification,
  options?: { skipOcr?: boolean },
): Promise<Classification> {
  const hasPolymerWindow = detectPolymerWindowCue(canvas);
  let ocrText = '';
  let prefix = '';

  if (!options?.skipOcr) {
    const ocr = await extractDenominationTextWithOcr(canvas);
    ocrText = ocr.rawText;
    prefix = ocr.prefix;
  }

  return fuseDenominationWithCues(tfjsResult, {
    ocrText,
    prefix,
    hasPolymerWindow,
  });
}
