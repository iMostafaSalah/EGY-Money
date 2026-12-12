import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, GitCompare, Upload } from 'lucide-react';
import {
  compareBanknotePair,
  computeMeanDeltaE,
  processEvidence,
  type Evidence,
} from '@/services/canvasForensics';
import { classifyBanknoteWithTFJS, type Classification } from '@/services/tfjsClassifier';
import { extractSerialPrefixWithOcr } from '@/services/serialOcr';
import { normalizePrefixInput } from '@/data/banknoteCatalog';

export interface PairBanknoteComparatorProps {
  primaryEvidence: Evidence;
  primaryClassification: Classification | null;
  primaryPrefix: string;
  primarySerialNumber: string;
}

export function PairBanknoteComparator({
  primaryEvidence,
  primaryClassification,
  primaryPrefix,
  primarySerialNumber,
}: PairBanknoteComparatorProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [secondEvidence, setSecondEvidence] = useState<Evidence | null>(null);
  const [secondClass, setSecondClass] = useState<Classification | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [prefixA, setPrefixA] = useState(primaryPrefix);
  const [serialA, setSerialA] = useState(primarySerialNumber);
  const [prefixB, setPrefixB] = useState('');
  const [serialB, setSerialB] = useState('');

  const effectivePrefixA = prefixA || primaryPrefix;
  const effectiveSerialA = serialA || primarySerialNumber;

  async function handleSecondUpload(file: File) {
    setBusy(true);
    setError('');
    try {
      const ev = await processEvidence(file, false, 'standard');
      setSecondEvidence(ev);
      const cls = await classifyBanknoteWithTFJS(ev.canvas, { lightingMode: 'standard' });
      setSecondClass(cls);
      const ocr = await extractSerialPrefixWithOcr(ev.canvas, cls.id);
      if (ocr.prefix) setPrefixB(ocr.prefix);
      if (ocr.serialNumber) setSerialB(ocr.serialNumber);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذر تحليل الورقة الثانية.');
    } finally {
      setBusy(false);
    }
  }

  const deltaE = useMemo(
    () => (secondEvidence ? computeMeanDeltaE(primaryEvidence.canvas, secondEvidence.canvas) : 0),
    [primaryEvidence.canvas, secondEvidence],
  );

  const comparison = useMemo(() => {
    if (!secondEvidence) return null;
    return compareBanknotePair(
      {
        hash: primaryEvidence.hash,
        banknoteId: primaryClassification?.id ?? 'unknown',
        prefix: normalizePrefixInput(effectivePrefixA),
        serialNumber: effectiveSerialA,
        aspectRatio: primaryEvidence.metrics.aspectRatio,
        sharpness: primaryEvidence.metrics.sharpness,
      },
      {
        hash: secondEvidence.hash,
        banknoteId: secondClass?.id ?? primaryClassification?.id ?? 'unknown',
        prefix: normalizePrefixInput(prefixB),
        serialNumber: serialB,
        aspectRatio: secondEvidence.metrics.aspectRatio,
        sharpness: secondEvidence.metrics.sharpness,
        deltaE,
      },
    );
  }, [
    primaryEvidence,
    primaryClassification,
    effectivePrefixA,
    effectiveSerialA,
    secondEvidence,
    secondClass,
    prefixB,
    serialB,
    deltaE,
  ]);

  return (
    <div className="pair-wrap" dir="rtl" data-testid="pair-comparator">
      <div className="pair-toolbar">
        <div className="pair-title">
          <GitCompare size={14} />
          <strong>مقارنة ورقتين وكشف السيريال المكرر</strong>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          aria-label="رفع الورقة الثانية للمقارنة"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleSecondUpload(f);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          className="pair-upload-btn"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
        >
          <Upload size={13} />
          {busy ? 'جارٍ التحليل…' : secondEvidence ? 'تغيير الورقة الثانية' : 'رفع الورقة الثانية'}
        </button>
      </div>

      {error && (
        <div className="error-message" role="alert">
          {error}
        </div>
      )}

      {comparison && (
        <div
          className={`pair-alert ${comparison.duplicateSerial ? 'duplicate' : comparison.sameFileHash ? 'warn' : 'distinct'}`}
          role="status"
          data-testid="pair-serial-alert"
        >
          {comparison.duplicateSerial ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
          <div>
            <strong>{comparison.serialAlertTitle}</strong>
            <p>{comparison.serialAlertDetail}</p>
          </div>
        </div>
      )}

      <div className="pair-grid">
        <div className="pair-card">
          <span className="pair-card-label">العينة الأولى (الأساسية)</span>
          <div className="pair-img-box">
            <img src={primaryEvidence.original} alt="العينة الأولى للمقارنة" />
          </div>
          <div className="pair-serial-inputs">
            <input
              type="text"
              aria-label="بريفكس العينة الأولى"
              placeholder="البريفكس (526/ف)"
              value={effectivePrefixA}
              onChange={(e) => setPrefixA(e.target.value)}
            />
            <input
              type="text"
              aria-label="الرقم المسلسل للعينة الأولى"
              placeholder="السيريال (3045000)"
              value={effectiveSerialA}
              onChange={(e) => setSerialA(e.target.value)}
            />
          </div>
          <small className="pair-meta" dir="ltr">
            {primaryClassification?.id ?? 'unclassified'} • SHA {primaryEvidence.hash.slice(0, 8)}
          </small>
        </div>

        <div className="pair-card">
          <span className="pair-card-label">العينة الثانية (المقارنة)</span>
          <div className="pair-img-box">
            {secondEvidence ? (
              <img src={secondEvidence.original} alt="العينة الثانية للمقارنة" />
            ) : (
              <button
                type="button"
                className="pair-empty-btn"
                onClick={() => inputRef.current?.click()}
              >
                <Upload size={18} />
                <span>اختر صورة الورقة الثانية</span>
              </button>
            )}
          </div>
          <div className="pair-serial-inputs">
            <input
              type="text"
              aria-label="بريفكس العينة الثانية"
              placeholder="البريفكس (526/ف)"
              value={prefixB}
              onChange={(e) => setPrefixB(e.target.value)}
            />
            <input
              type="text"
              aria-label="الرقم المسلسل للعينة الثانية"
              placeholder="السيريال (3045000)"
              value={serialB}
              onChange={(e) => setSerialB(e.target.value)}
            />
          </div>
          <small className="pair-meta" dir="ltr">
            {secondEvidence
              ? `${secondClass?.id ?? 'unclassified'} • SHA ${secondEvidence.hash.slice(0, 8)}`
              : 'AWAITING SPECIMEN B'}
          </small>
        </div>
      </div>

      {comparison && (
        <div className="pair-metrics-bar" dir="ltr">
          <div>
            <span>CIELAB ΔE</span>
            <b>{comparison.deltaE.toFixed(2)}</b>
          </div>
          <div>
            <span>ASPECT DIFF</span>
            <b>{comparison.aspectDiffPercent.toFixed(2)}%</b>
          </div>
          <div>
            <span>SHARPNESS Δ</span>
            <b>{comparison.sharpnessDiff.toFixed(1)}</b>
          </div>
        </div>
      )}
    </div>
  );
}
