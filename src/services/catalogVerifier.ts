import {
  banknoteCatalog,
  getCatalogSummary,
  lookupCatalogByPrefix,
  normalizePrefixInput,
  type BanknoteCatalogEntry,
} from '@/data/banknoteCatalog';

export type CatalogStatus = 'idle' | 'matched' | 'mismatch' | 'unlisted';

export interface CatalogSummary {
  totalEntries: number;
  samplePrefixes: string[];
  replacementPrefixes: string[];
  watermarks: string[];
  governors: string[];
}

export interface CatalogVerificationResult {
  status: CatalogStatus;
  normalizedPrefix: string;
  matchedEntry: BanknoteCatalogEntry | null;
  allMatches: BanknoteCatalogEntry[];
  isReplacement: boolean;
  scoreDelta: number;
  message: string;
  summary: CatalogSummary;
}

const LETTER_BY_ID: Record<string, string> = {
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

export function inspectSerialRegionContrast(canvas: HTMLCanvasElement): {
  readable: boolean;
  contrastScore: number;
} {
  const ctx = canvas.getContext('2d');
  if (!ctx) return { readable: false, contrastScore: 0 };
  const x = Math.floor(canvas.width * 0.62);
  const y = Math.floor(canvas.height * 0.08);
  const w = Math.max(8, Math.floor(canvas.width * 0.32));
  const h = Math.max(8, Math.floor(canvas.height * 0.24));
  const { data } = ctx.getImageData(x, y, Math.min(w, canvas.width - x), Math.min(h, canvas.height - y));
  let minL = 255, maxL = 0;
  for (let i = 0; i < data.length; i += 16) {
    const l = 0.299 * (data[i] ?? 0) + 0.587 * (data[i + 1] ?? 0) + 0.114 * (data[i + 2] ?? 0);
    if (l < minL) minL = l;
    if (l > maxL) maxL = l;
  }
  const contrastScore = Math.round(maxL - minL);
  return { readable: contrastScore >= 45, contrastScore };
}

export function verifyCatalogPrefix(params: {
  banknoteId: string;
  rawPrefix: string;
  issueYear?: number | null;
  governorName?: string;
}): CatalogVerificationResult {
  const { banknoteId, rawPrefix, issueYear, governorName } = params;
  const summary = getCatalogSummary(banknoteId);
  const normalizedPrefix = normalizePrefixInput(rawPrefix.trim());

  if (!normalizedPrefix) {
    return {
      status: 'idle',
      normalizedPrefix: '',
      matchedEntry: null,
      allMatches: [],
      isReplacement: false,
      scoreDelta: 0,
      message: 'أدخل بريفكس الورقة (مثل ٥٢٦/ف أو 526/ك) لمطابقته مع كتالوج تقرير البريفكس 24.',
      summary,
    };
  }

  const sameDenomMatches = lookupCatalogByPrefix(normalizedPrefix, banknoteId);
  if (sameDenomMatches.length > 0) {
    const exactEntry =
      sameDenomMatches.find((e) => {
        const yearOk = !issueYear || e.issueYear === issueYear;
        const govOk = !governorName || !e.governor || e.governor === governorName;
        return yearOk && govOk;
      }) ?? null;

    if (!exactEntry) {
      const ref = sameDenomMatches[0]!;
      return {
        status: 'mismatch',
        normalizedPrefix,
        matchedEntry: ref,
        allMatches: sameDenomMatches,
        isReplacement: ref.isReplacement,
        scoreDelta: -25,
        message: `تعارض في بيانات الإصدار: البريفكس ${normalizedPrefix} مسجل بتاريخ ${ref.issueDate || 'غير محدد'} وتوقيع ${ref.governor || 'غير محدد'}، ولا يتطابق مع السنة/المحافظ المدخل.`,
        summary,
      };
    }

    const repNote = exactEntry.isReplacement ? ' — إصدار إحلال نادر (Replacement Note)!' : '';
    return {
      status: 'matched',
      normalizedPrefix,
      matchedEntry: exactEntry,
      allMatches: sameDenomMatches,
      isReplacement: exactEntry.isReplacement,
      scoreDelta: 10,
      message: `تطابق مؤكد في الكتالوج: ${exactEntry.label} • تاريخ ${exactEntry.issueDate || 'غير مؤرخ'} • المحافظ: ${exactEntry.governor || 'غير محدد'}${repNote}`,
      summary,
    };
  }

  const globalMatches = lookupCatalogByPrefix(normalizedPrefix);
  if (globalMatches.length > 0) {
    const other = globalMatches[0]!;
    return {
      status: 'mismatch',
      normalizedPrefix,
      matchedEntry: other,
      allMatches: globalMatches,
      isReplacement: other.isReplacement,
      scoreDelta: -30,
      message: `تنبيه تزوير/تعارض: البريفكس ${normalizedPrefix} يتبع فئة "${other.label}" في الكتالوج وليس الفئة المكتشفة!`,
      summary,
    };
  }

  // Check if the Arabic prefix letter itself belongs to a different denomination
  const letterMatch = normalizedPrefix.match(/\/([غلكفدمطهـهنىي]+)$/);
  const letter = letterMatch?.[1];
  const expectedLetter = LETTER_BY_ID[banknoteId];
  if (letter && expectedLetter && letter !== expectedLetter) {
    const owner = banknoteCatalog.find((e) => e.prefixLetter === letter);
    return {
      status: 'mismatch',
      normalizedPrefix,
      matchedEntry: null,
      allMatches: [],
      isReplacement: false,
      scoreDelta: -28,
      message: `تعارض حرف البريفكس: الحرف "${letter}" مخصص لفئة "${owner?.label ?? 'أخرى'}"، بينما هذه الفئة تستخدم الحرف "${expectedLetter}".`,
      summary,
    };
  }

  return {
    status: 'unlisted',
    normalizedPrefix,
    matchedEntry: null,
    allMatches: [],
    isReplacement: false,
    scoreDelta: 0,
    message: `البريفكس ${normalizedPrefix} غير مرصود بعد في العدد 24 من تقرير البريفكس (قد يكون إصدارًا أحدث).`,
    summary,
  };
}
