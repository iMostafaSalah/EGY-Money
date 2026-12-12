import { Download, FileText, ShieldCheck, X } from 'lucide-react';
import { Limitations } from './shared';
import type { Evidence, SerialTamperingReport } from '@/services/canvasForensics';
import type { Classification } from '@/services/tfjsClassifier';
import type { DecisionResult, ManualCheck } from '@/services/decisionEngine';
import { verdictLabels } from '@/services/decisionEngine';
import { formatEgyptianCurrencySpeech } from '@/services/arabicCurrencySpeech';
import type { SafetyMarksReport } from '@/services/safetyMarksVerifier';
import type { CatalogVerificationResult } from '@/services/catalogVerifier';
import type { Banknote } from '@/data/cbeDatabase';

export interface ForensicReportModalProps {
  evidence: Evidence;
  classification: Classification;
  decision: DecisionResult;
  selected: Banknote | null | undefined;
  tactileItems: { label: string; detail: string }[];
  tactileChecks: ManualCheck[];
  safetyReport: SafetyMarksReport | null;
  catalogCheck: CatalogVerificationResult | null;
  serialTampering?: SerialTamperingReport | null;
  ocrDetected: boolean;
  issueYear: string;
  governorName: string;
  supportingShotsCount: number;
  onClose: () => void;
  onExportText: () => void;
  onSpeak: (text: string) => void;
}

function formatCheckLabel(val: ManualCheck | undefined): string {
  if (val === 'yes') return 'متحقق ✓';
  if (val === 'no') return 'غير موجود ✕';
  return 'غير مفحوص —';
}

export function ForensicReportModal({
  evidence,
  classification,
  decision,
  selected,
  tactileItems,
  tactileChecks,
  safetyReport,
  catalogCheck,
  serialTampering,
  ocrDetected,
  issueYear,
  governorName,
  supportingShotsCount,
  onClose,
  onExportText,
  onSpeak,
}: ForensicReportModalProps) {
  const caseId = `MLN-2026-${(evidence.hash.slice(0, 4) || '0000').toUpperCase()}`;
  const now = new Date();
  const dateStr = now.toLocaleDateString('ar-EG', { year: 'numeric', month: 'long', day: 'numeric' });
  const timeStr = now.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  return (
    <div className="modal-backdrop">
      <section
        className="modal report-modal qde-report"
        role="dialog"
        aria-modal="true"
        aria-label="التقرير الجنائي الرسمي"
        dir="rtl"
      >
        <button type="button" className="modal-close" aria-label="إغلاق التقرير" onClick={onClose}>
          <X size={20} />
        </button>

        {/* 1. Header & Chain-of-Custody Block */}
        <header className="qde-header">
          <div className="qde-title-block">
            <span className="report-mark">
              <ShieldCheck size={32} />
            </span>
            <div>
              <h2>مختبر مليونير للفحص الجنائي للعملات</h2>
              <small dir="ltr">QUESTIONED DOCUMENT EXAMINATION • EGP FORENSIC VERIFY AI</small>
            </div>
          </div>
          <div className="qde-case-meta">
            <div>
              <span>رقم الحالة / العينة</span>
              <strong dir="ltr">{caseId}</strong>
            </div>
            <div>
              <span>تاريخ وتوقيت الفحص</span>
              <strong>
                {dateStr} • {timeStr}
              </strong>
            </div>
          </div>
        </header>

        <div className="qde-custody-box">
          <div>
            <strong>سلسلة الحيازة الرقمية (Chain of Custody)</strong>
            <span>
              اسم الملف: {evidence.name} {evidence.synthetic ? '(عينة تعليمية مولدة)' : '(صورة دليل مرفوعة)'} •
              اللقطات الداعمة: {supportingShotsCount} / 3
            </span>
          </div>
          <code dir="ltr">SHA-256: {evidence.hash}</code>
        </div>

        {/* 2. Executive Verdict & Authenticity Breakdown */}
        <section className="qde-section">
          <h3>أولاً: القرار التنفيذي ونسبة الموثوقية</h3>
          <div className={`qde-verdict-banner ${decision.verdict}`}>
            <div>
              <span className="qde-verdict-tag">{verdictLabels[decision.verdict]}</span>
              <strong>{decision.headline}</strong>
              <p>{decision.reasons.join(' ')}</p>
            </div>
            <div className="qde-score-circle" dir="ltr">
              <b>{decision.score}%</b>
              <small>70% بصري • 30% يدوي</small>
            </div>
          </div>

          <div className="qde-two-col">
            <div className="qde-kv">
              <span>الفئة والخامة المكتشفة</span>
              <strong>
                {selected ? `${selected.value} جنيه مصري (${selected.substrate === 'polymer' ? 'بوليمر' : 'ورقي'})` : 'غير محددة'}
              </strong>
            </div>
            <div className="qde-kv">
              <span>مصدر التصنيف البصري</span>
              <strong>
                {classification.source === 'model' ? 'نموذج TF.js + المراجع' : 'التحليل البصري الإرشادي'} (
                {(classification.confidence * 100).toFixed(1)}%)
              </strong>
            </div>
          </div>

          <table className="qde-table">
            <thead>
              <tr>
                <th>بند الفحص اليدوي للملمس والخامة (30%)</th>
                <th>الحالة</th>
              </tr>
            </thead>
            <tbody>
              {tactileItems.map((item, idx) => (
                <tr key={item.label}>
                  <td>{item.label}</td>
                  <td>{formatCheckLabel(tactileChecks[idx])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {/* 3. Catalog & Prefix Cross-Reference Table */}
        <section className="qde-section">
          <h3>ثانياً: المطابقة مع كتالوج البريفكس والإصدارات (تقرير البريفكس 24)</h3>
          <table className="qde-table">
            <tbody>
              <tr>
                <th>البريفكس المرصود</th>
                <td>
                  {catalogCheck?.normalizedPrefix || 'غير مُدخل'}{' '}
                  {catalogCheck?.normalizedPrefix && (
                    <span className="qde-inline-tag">{ocrDetected ? 'مقروء تلقائياً (OCR)' : 'إدخال يدوي'}</span>
                  )}
                </td>
                <th>حالة المطابقة</th>
                <td>{catalogCheck?.message ?? 'لم يتم التحقق من البريفكس'}</td>
              </tr>
              <tr>
                <th>سلامة السيريال والتوقيع (ELA &amp; Noise)</th>
                <td colSpan={3} className={serialTampering?.tampered ? 'qde-tamper-warn' : ''}>
                  {serialTampering
                    ? `${serialTampering.statusLabel} — ${serialTampering.detail}`
                    : 'غير مفحوص'}
                </td>
              </tr>
              <tr>
                <th>تاريخ / سنة الإصدار</th>
                <td dir="ltr">{catalogCheck?.matchedEntry?.issueDate || issueYear || '—'}</td>
                <th>توقيع المحافظ</th>
                <td>{catalogCheck?.matchedEntry?.governor || governorName || '—'}</td>
              </tr>
              <tr>
                <th>العلامة المائية المتوقعة</th>
                <td dir="ltr">{catalogCheck?.matchedEntry?.watermark || '—'}</td>
                <th>خيط الأمان / 3D</th>
                <td dir="ltr">
                  {catalogCheck?.matchedEntry
                    ? `${catalogCheck.matchedEntry.securityThread || '-'} / ${catalogCheck.matchedEntry.thread3D || '-'}`
                    : '—'}
                </td>
              </tr>
              {catalogCheck?.isReplacement && (
                <tr>
                  <th>تصنيف خاص</th>
                  <td colSpan={3} className="qde-replacement-cell">
                    ✦ إصدار إحلال نادر (Replacement Note)
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>

        {/* 4. Quantitative Image & Safety Marks Metrics */}
        <section className="qde-section">
          <h3>ثالثاً: القياسات الكمية للصورة ومكتبة علامات الأمان</h3>
          <table className="qde-table">
            <thead>
              <tr>
                <th>المقياس البصري / الإحصائي</th>
                <th>القيمة</th>
                <th>المقياس البصري / الإحصائي</th>
                <th>القيمة</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>حدة التفاصيل (Laplacian)</td>
                <td dir="ltr">{evidence.metrics.sharpness.toFixed(2)}</td>
                <td>متوسط الإضاءة / الوهج</td>
                <td dir="ltr">
                  {evidence.metrics.luminance.toFixed(1)} / 255 ({evidence.metrics.glare.toFixed(1)}%)
                </td>
              </tr>
              <tr>
                <td>التباين (Variance)</td>
                <td dir="ltr">{evidence.metrics.variance.toFixed(2)}</td>
                <td>الالتواء (Skewness)</td>
                <td dir="ltr">{evidence.metrics.skewness.toFixed(3)}</td>
              </tr>
              <tr>
                <td>التفرطح (Kurtosis)</td>
                <td dir="ltr">{evidence.metrics.kurtosis.toFixed(3)}</td>
                <td>الإنتروبيا (Entropy)</td>
                <td dir="ltr">{evidence.metrics.entropy.toFixed(3)}</td>
              </tr>
              <tr>
                <td>فحص التداخل الدوري (1D FFT Moiré)</td>
                <td dir="ltr">{(evidence.metrics.moire * 100).toFixed(1)}%</td>
                <td>تقييم مكتبة علامات الأمان الشاملة</td>
                <td dir="ltr">{safetyReport ? `${safetyReport.overallScore}%` : '—'}</td>
              </tr>
              <tr>
                <td>شذوذ السيريال الموضعي (ELA / Noise Ratio)</td>
                <td dir="ltr">
                  {serialTampering
                    ? `${serialTampering.elaRatio.toFixed(2)}x / ${serialTampering.noiseRatio.toFixed(2)}x (${serialTampering.serialTamperingScore}%)`
                    : '—'}
                </td>
                <td>حالة سلامة السيريال</td>
                <td>{serialTampering?.statusLabel ?? '—'}</td>
              </tr>
            </tbody>
          </table>

          {safetyReport && (
            <div className="qde-safety-summary">
              <span>الهيكلية والماء/الشريط: {safetyReport.structural.score}%</span>
              <span>جودة الطباعة الدقيقة: {safetyReport.printQuality.score}%</span>
              <span>
                الألياف والأحبار (أحمر: {safetyReport.colorFluorescent.redFibers} • أزرق:{' '}
                {safetyReport.colorFluorescent.blueFibers}): {safetyReport.colorFluorescent.score}%
              </span>
            </div>
          )}
        </section>

        {/* 5. Visual Evidence Exhibit */}
        <section className="qde-section">
          <h3>رابعاً: مرفق الدليل البصري (Visual Evidence Exhibit)</h3>
          <div className="qde-exhibit-frame">
            <img src={evidence.original} alt={`دليل الفحص الجنائي — ${caseId}`} />
          </div>
        </section>

        <footer className="qde-footer">
          <div>
            <span>توقيع الفاحص / النظام:</span>
            <b>EGP Forensic Verify AI — Lab v1.0</b>
          </div>
          <p>
            تقرير إرشادي للتوعية والفحص الأولي؛ لا يُعد شهادة أصالة قانونية ولا يغني عن الفحص الرسمي لدى البنك المركزي المصري.
          </p>
        </footer>

        <Limitations />

        <div className="modal-actions">
          <button type="button" className="primary-button" onClick={() => window.print()}>
            <FileText size={17} /> طباعة / حفظ PDF
          </button>
          <button type="button" className="secondary-button" onClick={onExportText}>
            <Download size={17} /> تنزيل التقرير النصي
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={() =>
              onSpeak(
                `نتيجة الفحص لفئة ${selected ? formatEgyptianCurrencySpeech(selected.value) : 'غير محددة'}. ${decision.headline}. ${decision.reasons[0] ?? ''}`,
              )
            }
          >
            قراءة النتيجة
          </button>
        </div>
      </section>
    </div>
  );
}
