import { useRef, useState, type PointerEvent } from 'react';
import { Eye, EyeOff, ZoomIn } from 'lucide-react';
import { getReferenceImages } from '@/data/referenceManifest';

export interface ReferenceComparatorProps {
  sampleSrc: string;
  banknoteId: string;
  preferredSide: 'front' | 'back';
  denominationLabel: string;
}

export function ReferenceComparator({
  sampleSrc,
  banknoteId,
  preferredSide,
  denominationLabel,
}: ReferenceComparatorProps) {
  const refs = getReferenceImages(banknoteId);
  const initialIdx = Math.max(
    0,
    refs.findIndex((r) => r.side === preferredSide),
  );
  const [refIdx, setRefIdx] = useState(initialIdx);
  const [loupeZoom, setLoupeZoom] = useState<2 | 3 | 4>(3);
  const [loupeEnabled, setLoupeEnabled] = useState(true);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const sampleImgRef = useRef<HTMLImageElement>(null);
  const refImgRef = useRef<HTMLImageElement>(null);

  const activeRef = refs[Math.min(refIdx, Math.max(0, refs.length - 1))] ?? refs[0];

  function handlePointer(e: PointerEvent<HTMLDivElement>, imgEl: HTMLImageElement | null) {
    if (!loupeEnabled) return;
    const imgRect = imgEl?.getBoundingClientRect();
    const rect =
      imgRect && imgRect.width > 0 && imgRect.height > 0
        ? imgRect
        : e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    setPos({ x, y });
  }

  function loupeStyle(src: string, imgEl: HTMLImageElement | null, coords: { x: number; y: number }) {
    const rect = imgEl?.getBoundingClientRect();
    const w = rect?.width ?? 0;
    const h = rect?.height ?? 0;
    if (w > 0 && h > 0) {
      return {
        left: `${coords.x * 100}%`,
        top: `${coords.y * 100}%`,
        backgroundImage: `url("${src}")`,
        backgroundSize: `${w * loupeZoom}px ${h * loupeZoom}px`,
        backgroundPosition: `calc(50% - ${coords.x * w * loupeZoom}px) calc(50% - ${coords.y * h * loupeZoom}px)`,
      };
    }
    return {
      left: `${coords.x * 100}%`,
      top: `${coords.y * 100}%`,
      backgroundImage: `url("${src}")`,
      backgroundSize: `${loupeZoom * 100}% ${loupeZoom * 100}%`,
      backgroundPosition: `${coords.x * 100}% ${coords.y * 100}%`,
    };
  }

  return (
    <div className="comparator-wrap" dir="rtl">
      <div className="comparator-toolbar">
        <div className="comparator-zoom-group" role="group" aria-label="تكبير العدسة المتزامنة">
          <ZoomIn size={13} />
          {([2, 3, 4] as const).map((z) => (
            <button
              key={z}
              type="button"
              aria-pressed={loupeZoom === z}
              className={loupeZoom === z ? 'active' : ''}
              onClick={() => setLoupeZoom(z)}
            >
              {z}x
            </button>
          ))}
        </div>

        <button
          type="button"
          className={`comparator-loupe-btn ${loupeEnabled ? 'active' : ''}`}
          aria-pressed={loupeEnabled}
          onClick={() => setLoupeEnabled((v) => !v)}
        >
          {loupeEnabled ? <Eye size={13} /> : <EyeOff size={13} />}
          {loupeEnabled ? 'إخفاء العدسة' : 'إظهار العدسة'}
        </button>

        {refs.length > 1 && (
          <div className="comparator-side-group" role="group" aria-label="وجه العينة المرجعية">
            {refs.map((r, i) => (
              <button
                key={r.url}
                type="button"
                aria-pressed={i === Math.min(refIdx, refs.length - 1)}
                className={i === Math.min(refIdx, refs.length - 1) ? 'active' : ''}
                onClick={() => setRefIdx(i)}
              >
                {r.side === 'front' ? 'أمامي' : r.side === 'back' ? 'خلفي' : `عينة ${i + 1}`}
              </button>
            ))}
          </div>
        )}

        <span className="comparator-coords" dir="ltr" aria-live="polite">
          {pos ? `X: ${Math.round(pos.x * 100)}% • Y: ${Math.round(pos.y * 100)}% • ${loupeZoom}x` : 'HOVER / TOUCH TO INSPECT'}
        </span>
      </div>

      <div className="comparator-grid">
        <div className="comparator-pane">
          <span className="comparator-pane-label">العينة المفحوصة</span>
          <div
            className="comparator-stage"
            data-testid="comparator-sample-stage"
            onPointerMove={(e) => handlePointer(e, sampleImgRef.current)}
            onPointerDown={(e) => handlePointer(e, sampleImgRef.current)}
            onPointerLeave={() => setPos(null)}
          >
            <div className="comparator-img-frame">
              <img ref={sampleImgRef} src={sampleSrc} alt="العينة المفحوصة" />
              {loupeEnabled && pos && (
                <div
                  className="sync-loupe"
                  data-testid="sample-loupe"
                  style={loupeStyle(sampleSrc, sampleImgRef.current, pos)}
                >
                  <span className="loupe-crosshair" />
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="comparator-pane">
          <span className="comparator-pane-label">
            العينة المرجعية الأصلية ({denominationLabel})
          </span>
          <div
            className="comparator-stage"
            data-testid="comparator-ref-stage"
            onPointerMove={(e) => handlePointer(e, refImgRef.current)}
            onPointerDown={(e) => handlePointer(e, refImgRef.current)}
            onPointerLeave={() => setPos(null)}
          >
            {activeRef ? (
              <div className="comparator-img-frame">
                <img
                  ref={refImgRef}
                  src={activeRef.url}
                  alt={`العينة المرجعية الأصلية — ${denominationLabel}`}
                />
                {loupeEnabled && pos && (
                  <div
                    className="sync-loupe"
                    data-testid="ref-loupe"
                    style={loupeStyle(activeRef.url, refImgRef.current, pos)}
                  >
                    <span className="loupe-crosshair" />
                  </div>
                )}
              </div>
            ) : (
              <p className="comparator-empty">لا تتوفر صورة مرجعية لهذه الفئة.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
