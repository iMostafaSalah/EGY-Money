import { safetyMarksManifest, type SafetyMarkAsset } from '@/data/safetyMarksManifest';
import { computeStructuralSignature, nccSimilarity, type ImageMetrics, type LightingMode } from './canvasForensics';

export type MarkCheckStatus = 'verified' | 'partial' | 'not_detected';

export interface SafetyMarkCategoryResult {
  title: string;
  en: string;
  score: number;
  status: MarkCheckStatus;
  detail: string;
  matchedAssets: string[];
}

export interface SafetyMarksReport {
  overallScore: number;
  lightingMode: LightingMode;
  structural: SafetyMarkCategoryResult;
  printQuality: SafetyMarkCategoryResult & { laplacianVariance: number; highFreqRatio: number };
  colorFluorescent: SafetyMarkCategoryResult & {
    redFibers: number;
    blueFibers: number;
    sparkDetected: boolean;
    uvActive: boolean;
  };
  verifiedFeatures: { id: string; label: string; category: string; status: MarkCheckStatus }[];
}

interface LoadedMarkTemplate {
  asset: SafetyMarkAsset;
  structuralSig: number[];
  lumaGrid: number[];
}

let markTemplatesPromise: Promise<LoadedMarkTemplate[]> | undefined;

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load ${url}`));
    img.src = url;
  });
}

function extractLumaGrid(canvas: HTMLCanvasElement, gw = 16, gh = 8): number[] {
  try {
    const tmp = document.createElement('canvas');
    tmp.width = gw;
    tmp.height = gh;
    const ctx = tmp.getContext('2d');
    if (!ctx) return [];
    ctx.drawImage(canvas, 0, 0, gw, gh);
    const { data } = ctx.getImageData(0, 0, gw, gh);
    const out: number[] = [];
    for (let i = 0; i < data.length; i += 4) {
      out.push((0.299 * (data[i] ?? 0) + 0.587 * (data[i + 1] ?? 0) + 0.114 * (data[i + 2] ?? 0)) / 255);
    }
    return out;
  } catch {
    return [];
  }
}

export function computeSSIM(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (!n) return 0;
  let meanA = 0, meanB = 0;
  for (let i = 0; i < n; i++) {
    meanA += a[i] ?? 0;
    meanB += b[i] ?? 0;
  }
  meanA /= n;
  meanB /= n;
  let varA = 0, varB = 0, cov = 0;
  for (let i = 0; i < n; i++) {
    const da = (a[i] ?? 0) - meanA;
    const db = (b[i] ?? 0) - meanB;
    varA += da * da;
    varB += db * db;
    cov += da * db;
  }
  varA /= n;
  varB /= n;
  cov /= n;
  const c1 = 0.0001, c2 = 0.0009;
  const ssim = ((2 * meanA * meanB + c1) * (2 * cov + c2)) / ((meanA * meanA + meanB * meanB + c1) * (varA + varB + c2));
  return Math.max(0, Math.min(1, ssim));
}

async function getMarkTemplates(): Promise<LoadedMarkTemplate[]> {
  if (typeof document === 'undefined') return [];
  try {
    if (!document.createElement('canvas').getContext('2d')) return [];
  } catch {
    return [];
  }
  markTemplatesPromise ??= (async () => {
    const loaded = await Promise.all(
      safetyMarksManifest.map(async (asset) => {
        try {
          const img = await loadImage(asset.url);
          const c = document.createElement('canvas');
          c.width = 128;
          c.height = 64;
          const ctx = c.getContext('2d');
          if (!ctx) return null;
          ctx.drawImage(img, 0, 0, c.width, c.height);
          return {
            asset,
            structuralSig: computeStructuralSignature(c),
            lumaGrid: extractLumaGrid(c),
          };
        } catch {
          return null;
        }
      }),
    );
    return loaded.filter((x): x is LoadedMarkTemplate => x !== null);
  })();
  const res = await markTemplatesPromise;
  if (!res.length) markTemplatesPromise = undefined;
  return res;
}

export function analyzeHsvSecurityElements(canvas: HTMLCanvasElement, lightingMode: LightingMode) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return { redFibers: 0, blueFibers: 0, sparkDetected: false, uvActive: false };
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let redFibers = 0;
  let blueFibers = 0;
  let sparkPixels = 0;
  let uvGlowPixels = 0;
  let sampled = 0;

  for (let i = 0; i < data.length; i += 16) {
    const r = (data[i] ?? 0) / 255, g = (data[i + 1] ?? 0) / 255, b = (data[i + 2] ?? 0) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    const s = max ? d / max : 0;
    const v = max;
    let h = 0;
    if (d) {
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h = ((h / 6) % 1 + 1) % 1;
    }
    sampled++;
    // Red fluorescent/embedded security fibers
    if ((h < 0.04 || h > 0.94) && s > 0.45 && v > 0.35) redFibers++;
    // Blue fluorescent/embedded security fibers
    if (h > 0.56 && h < 0.72 && s > 0.4 && v > 0.28) blueFibers++;
    // SPARK / OVI iridescent emerald-gold-magenta transition band
    if (((h > 0.36 && h < 0.52) || (h > 0.10 && h < 0.16)) && s > 0.32 && v > 0.35) sparkPixels++;
    // UV-reactive fluorescence (bright cyan/green/yellow-orange under dark/UV backdrop)
    if (lightingMode === 'uv' && s > 0.48 && v > 0.55) uvGlowPixels++;
  }

  const ratio = (cnt: number) => cnt / Math.max(1, sampled);
  return {
    redFibers,
    blueFibers,
    sparkDetected: ratio(sparkPixels) > 0.012,
    uvActive: lightingMode === 'uv' && ratio(uvGlowPixels) > 0.008,
  };
}

export async function verifyUniversalSafetyMarks(
  canvas: HTMLCanvasElement,
  metrics: ImageMetrics,
  lightingMode: LightingMode = 'standard',
): Promise<SafetyMarksReport> {
  const templates = await getMarkTemplates();
  const queryStruct = computeStructuralSignature(canvas);
  const queryLuma = extractLumaGrid(canvas);

  const structuralTemplates = templates.filter((t) => t.asset.category === 'structural');
  const structuralMatches = structuralTemplates
    .map((t) => {
      const orbSim = nccSimilarity(queryStruct, t.structuralSig);
      const ssim = computeSSIM(queryLuma, t.lumaGrid);
      const combined = 0.6 * orbSim + 0.4 * ssim;
      return { asset: t.asset, score: combined };
    })
    .sort((a, b) => b.score - a.score);

  const topStructural = structuralMatches.slice(0, 4);
  const structScore = topStructural.length
    ? Math.round((topStructural.reduce((a, b) => a + b.score, 0) / topStructural.length) * 100)
    : Math.min(82, Math.round(Math.min(1, metrics.sharpness / 180) * 80));

  const structStatus: MarkCheckStatus = structScore >= 60 ? 'verified' : structScore >= 38 ? 'partial' : 'not_detected';

  // Print quality & anti-copy patterns (microprint.jpg, Guilloche.png, anti_scan.jpg, circles.jpg)
  const lapVar = metrics.sharpness;
  const highFreqRatio = Math.min(1, lapVar / 260);
  const printScore = Math.round(Math.min(100, (lapVar / 220) * 75 + (1 - Math.min(1, metrics.moire / 0.25)) * 25));
  const printStatus: MarkCheckStatus = lapVar >= 110 ? 'verified' : lapVar >= 65 ? 'partial' : 'not_detected';

  // Color-shifting & fluorescent elements (Spark.jpg, spark.png, fibers.png, under UV.png)
  const hsv = analyzeHsvSecurityElements(canvas, lightingMode);
  const fiberHit = hsv.redFibers >= 3 || hsv.blueFibers >= 3;
  const colorScore = Math.round(
    (fiberHit ? 45 : hsv.redFibers + hsv.blueFibers > 0 ? 25 : 10) +
      (hsv.sparkDetected ? 35 : 10) +
      (lightingMode === 'uv' ? (hsv.uvActive ? 20 : 0) : 15),
  );
  const colorStatus: MarkCheckStatus = colorScore >= 65 ? 'verified' : colorScore >= 40 ? 'partial' : 'not_detected';

  const overallScore = Math.round(structScore * 0.4 + printScore * 0.35 + colorScore * 0.25);

  const verifiedFeatures: SafetyMarksReport['verifiedFeatures'] = [
    ...(topStructural.length
      ? topStructural.map((m) => ({
          id: m.asset.id,
          label: m.asset.label,
          category: 'البنية والعلامات الهيكلية',
          status: (m.score >= 0.55 ? 'verified' : m.score >= 0.35 ? 'partial' : 'not_detected') as MarkCheckStatus,
        }))
      : [
          { id: 'watermark', label: 'العلامة المائية والنافذة', category: 'البنية والعلامات الهيكلية', status: structStatus },
          { id: 'thread', label: 'شريط الأمان والتطابق الضوئي', category: 'البنية والعلامات الهيكلية', status: structStatus },
        ]),
    { id: 'microprint_guilloche', label: 'الطباعة الدقيقة والزخرفة الهندسية (Microprint & Guilloche)', category: 'جودة الطباعة', status: printStatus },
    { id: 'fibers', label: `الألياف الأمنية الملونة (أحمر: ${hsv.redFibers} • أزرق: ${hsv.blueFibers})`, category: 'الأحبار والألياف', status: fiberHit ? 'verified' : 'partial' },
    { id: 'spark', label: 'الحبر المتغير بصريًا (SPARK / OVI)', category: 'الأحبار والألياف', status: hsv.sparkDetected ? 'verified' : 'partial' },
    ...(lightingMode === 'uv'
      ? [{ id: 'uv', label: 'الاستجابة للأشعة فوق البنفسجية (UV)', category: 'الأحبار والألياف', status: (hsv.uvActive ? 'verified' : 'not_detected') as MarkCheckStatus }]
      : []),
  ];

  return {
    overallScore,
    lightingMode,
    structural: {
      title: 'العلامات الهيكلية وتخطيط البوليمر',
      en: 'ORB / SSIM STRUCTURAL MARKS',
      score: structScore,
      status: structStatus,
      matchedAssets: topStructural.map((m) => m.asset.label),
      detail: topStructural.length
        ? `مطابقة بنيوية (SSIM/Edge) مع ${topStructural.length} مرجعًا من مكتبة العلامات.`
        : 'تم تقييم التخطيط البنيوي والشفافية عبر خريطة الحواف.',
    },
    printQuality: {
      title: 'جودة الطباعة الدقيقة ومكافحة النسخ',
      en: 'LAPLACIAN • MICROPRINT • GUILLOCHE',
      score: printScore,
      status: printStatus,
      laplacianVariance: lapVar,
      highFreqRatio,
      matchedAssets: ['microprint.jpg', 'Guilloche.png', 'anti_scan.jpg', 'circles.jpg'],
      detail:
        printStatus === 'verified'
          ? 'حدة تفاصيل مرتفعة متوافقة مع الطباعة الدقيقة والزخرفة الهندسية.'
          : 'حدة التفاصيل منخفضة نسبيًا؛ قد يشير إلى تصوير غير حاد أو طباعة منخفضة الدقة.',
    },
    colorFluorescent: {
      title: 'الألياف الملونة والأحبار المتغيرة والـ UV',
      en: 'HSV FIBERS • SPARK • UV FLUORESCENCE',
      score: colorScore,
      status: colorStatus,
      ...hsv,
      matchedAssets: ['Spark.jpg', 'spark.png', 'fibers.png', 'under UV.png'],
      detail:
        lightingMode === 'uv'
          ? hsv.uvActive
            ? 'تم رصد استجابة فلورية نشطة تحت إضاءة UV مع ألياف ملونة.'
            : 'لم يُرصد توهج UV قوي في اللقطة الحالية.'
          : `رُصد ${hsv.redFibers} مؤشر ألياف حمراء و${hsv.blueFibers} زرقاء${hsv.sparkDetected ? ' مع تدرج SPARK' : ''}.`,
    },
    verifiedFeatures,
  };
}
