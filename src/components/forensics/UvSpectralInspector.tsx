import { useMemo, useState } from 'react';
import { Sparkles, Sun } from 'lucide-react';
import { renderSpectralChannel, type SpectralMode } from '@/services/canvasForensics';
import { safetyMarksManifest } from '@/data/safetyMarksManifest';

export interface UvSpectralInspectorProps {
  canvas: HTMLCanvasElement;
  fallbackSrc: string;
  redFibers?: number | undefined;
  blueFibers?: number | undefined;
}

const UV_REF_ASSET = safetyMarksManifest.find((a) => a.id === 'under_uv');

const MODE_LABELS: { id: SpectralMode; label: string; hud: string }[] = [
  { id: 'uv_sim', label: 'محاكاة UV (365nm)', hud: '365nm UV SIMULATION' },
  { id: 'hsv_mask', label: 'عزل الألياف الفلوريسنت (HSV Mask)', hud: 'HSV FLUORESCENCE MASK' },
  { id: 'rb_channel', label: 'قناة الأزرق/الأحمر (Blue/Red Channel)', hud: 'BLUE/RED CHANNEL ISOLATION' },
];

export function UvSpectralInspector({
  canvas,
  fallbackSrc,
  redFibers,
  blueFibers,
}: UvSpectralInspectorProps) {
  const [spectralMode, setSpectralMode] = useState<SpectralMode>('uv_sim');
  const spectral = useMemo(() => renderSpectralChannel(canvas, spectralMode), [canvas, spectralMode]);
  const activeMeta = MODE_LABELS.find((m) => m.id === spectralMode) ?? MODE_LABELS[0]!;

  return (
    <div className="uv-wrap" dir="rtl" data-testid="uv-spectral-inspector">
      <div className="uv-toolbar">
        <div className="uv-mode-group" role="group" aria-label="أوضاع الفحص الطيفي">
          <Sun size={13} />
          {MODE_LABELS.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={spectralMode === m.id}
              className={spectralMode === m.id ? 'active' : ''}
              onClick={() => setSpectralMode(m.id)}
            >
              {m.label}
            </button>
          ))}
        </div>

        <span className="uv-stats-pill" dir="ltr" aria-live="polite">
          FLUO: {spectral.fluorescentPercent.toFixed(2)}% • FIBERS: {spectral.fiberPercent.toFixed(2)}%
        </span>
      </div>

      <div className="uv-grid">
        <div className="uv-stage">
          <img
            src={spectral.dataUrl || fallbackSrc}
            alt="معاينة التحليل الطيفي والأشعة فوق البنفسجية"
            data-testid="uv-spectral-img"
          />
          <span className="uv-hud" dir="ltr">
            {activeMeta.hud}
          </span>
        </div>

        <aside className="uv-ref-card">
          <div className="uv-ref-head">
            <Sparkles size={13} />
            <strong>المرجع القياسي تحت UV</strong>
          </div>
          {UV_REF_ASSET && (
            <div className="uv-ref-img-wrap">
              <img src={UV_REF_ASSET.url} alt={UV_REF_ASSET.label} />
              <span>under UV.png</span>
            </div>
          )}
          <div className="uv-ref-metrics">
            <span>
              التوهج الفلوري: <b dir="ltr">{spectral.fluorescentPercent.toFixed(2)}%</b>
            </span>
            {redFibers !== undefined && blueFibers !== undefined && (
              <span>
                الألياف (HSV): <b dir="ltr">R:{redFibers} / B:{blueFibers}</b>
              </span>
            )}
          </div>
          <p className="uv-ref-guide">
            تحت مصباح 365nm الحقيقي تتوهج الألياف الأمنية المغروسة ومربع الفئة وخيط الأمان. هذا الفحص محاكاة
            لونية/طيفية ولا يغني عن مصباح UV الفيزيائي.
          </p>
        </aside>
      </div>
    </div>
  );
}
