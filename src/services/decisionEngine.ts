import type { ImageMetrics, SerialTamperingReport } from './canvasForensics';
import type { Classification } from './tfjsClassifier';
import type { SafetyMarksReport } from './safetyMarksVerifier';
import type { CatalogVerificationResult } from './catalogVerifier';
import { checkChronologicalConsistency } from '@/data/cbeDatabase';
export type ManualCheck = 'yes' | 'no' | 'unknown';
export type Verdict = 'good_signs' | 'preliminary' | 'inconclusive' | 'suspicious';
export interface ChronologyInput { issueYear: number | null; governorName: string }
export interface DecisionResult {
  verdict: Verdict;
  score: number;
  visualScore: number;
  manualScore: number;
  headline: string;
  reasons: string[];
}
export const verdictLabels: Record<Verdict,string> = {
  good_signs: 'مرجح أنها حقيقية',
  preliminary: 'حقيقية مبدئياً',
  inconclusive: 'غير حاسم — امتناع',
  suspicious: 'مؤشرات اشتباه',
};
export function fuseEvidence(
  metrics: ImageMetrics,
  classification: Classification,
  checks: ManualCheck[],
  synthetic = false,
  chronology?: ChronologyInput,
  safetyReport?: SafetyMarksReport | null,
  catalogResult?: CatalogVerificationResult | null,
  serialTampering?: SerialTamperingReport | null,
): DecisionResult {
  const chrono = chronology ? checkChronologicalConsistency(chronology.issueYear, chronology.governorName) : null;
  // An unrecognized denomination must never be scored: a guessed note id would
  // drive prefix/catalog mismatch penalties and false suspicion alerts.
  if (classification.unrecognized) {
    return {
      verdict: 'inconclusive',
      score: 0,
      visualScore: 0,
      manualScore: 0,
      headline: 'غير حاسم — لم يتم التعرف على العملة',
      reasons: [
        'لم يتم التعرف على فئة العملة بوضوح. أعد التصوير في إضاءة أوضح وتأكد من ظهور العملة كاملة داخل الإطار. لا تُطبَّق مؤشرات اشتباه دون فئة مؤكدة.',
      ],
    };
  }
  if(chrono && chrono.checked && !chrono.consistent) {
    return {verdict:'suspicious',score:25,visualScore:25,manualScore:0,headline:'مؤشرات اشتباه — نسبة التطابق 25%',reasons:[chrono.note]};
  }
  if(catalogResult && catalogResult.status === 'mismatch') {
    return {verdict:'suspicious',score:28,visualScore:28,manualScore:0,headline:'مؤشرات اشتباه — نسبة التطابق 28%',reasons:[catalogResult.message]};
  }
  if(synthetic) {
    return {verdict:'inconclusive',score:0,visualScore:0,manualScore:0,headline:verdictLabels.inconclusive,reasons:['نموذج تعليمي مُولّد، وليس ورقة نقدية حقيقية. لا يُستخدم لاختبار دقة الأصالة.']};
  }
  if(metrics.quality==='poor') {
    return {verdict:'inconclusive',score:0,visualScore:0,manualScore:0,headline:verdictLabels.inconclusive,reasons:['جودة الصورة غير كافية. أعد التصوير بإضاءة منتظمة وثبات الكاميرا.']};
  }
  if(metrics.moire>.22) {
    return {verdict:'inconclusive',score:0,visualScore:0,manualScore:0,headline:verdictLabels.inconclusive,reasons:['نمط دوري محتمل؛ قد ينتج من الشاشة أو تفاصيل الطباعة. أعد تصوير الورقة مباشرة.']};
  }
  if(classification.source==='heuristic' && !safetyReport) {
    return {verdict:'inconclusive',score:0,visualScore:0,manualScore:0,headline:verdictLabels.inconclusive,reasons:['الأدلة المتاحة لا تكفي. التقدير اللوني وحده غير معاير ولا يثبت الأصالة.']};
  }

  const qualityScore = Math.min(
    100,
    (metrics.sharpness / 180) * 70 +
      (1 - Math.min(1, metrics.glare / 20)) * 15 +
      (1 - Math.min(1, metrics.moire / 0.25)) * 15,
  );
  const confScore = Math.min(100, Math.max(0, classification.confidence * 100));
  const baseVisual = safetyReport
    ? 0.35 * confScore + 0.15 * qualityScore + 0.5 * safetyReport.overallScore
    : 0.6 * confScore + 0.4 * qualityScore;
  const visualScore = Math.min(100, Math.max(0, Math.round(baseVisual + (catalogResult?.scoreDelta ?? 0))));

  const activeChecks = checks.length ? checks : (['unknown', 'unknown', 'unknown'] as ManualCheck[]);
  const yesCount = activeChecks.filter((c) => c === 'yes').length;
  const noCount = activeChecks.filter((c) => c === 'no').length;
  const manualScore = Math.round((yesCount / activeChecks.length) * 100);

  if (serialTampering?.tampered) {
    const tamperedScore = Math.min(38, Math.max(15, 100 - serialTampering.serialTamperingScore));
    return {
      verdict: 'suspicious',
      score: tamperedScore,
      visualScore: Math.min(visualScore, tamperedScore),
      manualScore,
      headline: `مؤشرات اشتباه — نسبة التطابق ${tamperedScore}%`,
      reasons: [`اشتباه في كشط أو تلاعب موضعي بمنطقة السيريال والتوقيع: ${serialTampering.detail}`],
    };
  }

  let score = Math.round(0.7 * visualScore + 0.3 * manualScore);
  if (noCount >= 2) {
    score = Math.min(score, 42);
    return {
      verdict: 'suspicious',
      score,
      visualScore,
      manualScore,
      headline: `مؤشرات اشتباه — نسبة التطابق ${score}%`,
      reasons: ['أبلغ المستخدم عن غياب خاصيتين أمنيتين أو أكثر. اطلب فحصًا لدى بنك.'],
    };
  }

  if (score >= 75) {
    return {
      verdict: 'good_signs',
      score,
      visualScore,
      manualScore,
      headline: `مرجح أنها حقيقية بنسبة ${score}%`,
      reasons: [`تطابق بصري وأمني مرتفع (${visualScore}%) مع تحقق يدوي (${manualScore}%). لا يغني عن الفحص البنكي الرسمي.`],
    };
  }
  if (score >= 50) {
    return {
      verdict: 'preliminary',
      score,
      visualScore,
      manualScore,
      headline: `حقيقية مبدئياً بنسبة ${score}% — يُنصح بإكمال الفحص اليدوي للملمس والخامة`,
      reasons: [`المؤشرات البصرية جيدة (${visualScore}%)؛ أكمل فحص الخامة والملمس لرفع دقة التقييم.`],
    };
  }
  return {
    verdict: 'suspicious',
    score,
    visualScore,
    manualScore,
    headline: `مؤشرات اشتباه — نسبة التطابق ${score}%`,
    reasons: ['انخفاض نسبة التطابق البصري أو الأمني. يُنصح بمراجعة أقرب فرع بنك للتحقق.'],
  };
}
