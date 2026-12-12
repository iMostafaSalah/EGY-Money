import { useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Blend, RotateCcw } from 'lucide-react';

export interface SeeThroughOverlayProps {
  frontSrc: string;
  backSrc: string;
}

export function SeeThroughOverlay({ frontSrc, backSrc }: SeeThroughOverlayProps) {
  const [opacity, setOpacity] = useState(50);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [blendMode, setBlendMode] = useState<'normal' | 'difference'>('normal');

  function resetAlignment() {
    setOffsetX(0);
    setOffsetY(0);
    setOpacity(50);
  }

  function nudgeX(delta: number) {
    setOffsetX((v) => Math.min(20, Math.max(-20, v + delta)));
  }

  function nudgeY(delta: number) {
    setOffsetY((v) => Math.min(20, Math.max(-20, v + delta)));
  }

  return (
    <div className="overlay-wrap" dir="rtl">
      <div className="overlay-toolbar">
        <div className="overlay-blend-group" role="group" aria-label="وضع الدمج البصري">
          <Blend size={13} />
          <button
            type="button"
            aria-pressed={blendMode === 'normal'}
            className={blendMode === 'normal' ? 'active' : ''}
            onClick={() => setBlendMode('normal')}
          >
            شفافية عادية (Opacity)
          </button>
          <button
            type="button"
            aria-pressed={blendMode === 'difference'}
            className={blendMode === 'difference' ? 'active' : ''}
            onClick={() => setBlendMode('difference')}
          >
            إبراز الفروق (Difference)
          </button>
        </div>

        <button type="button" className="overlay-reset-btn" onClick={resetAlignment}>
          <RotateCcw size={12} />
          إعادة ضبط المحاذاة
        </button>
      </div>

      <div className="overlay-stage" data-testid="see-through-stage">
        <img
          src={frontSrc}
          alt="الوجه الأمامي (طبقة الأساس)"
          className="overlay-layer-img"
        />
        <img
          src={backSrc}
          alt="الوجه الخلفي المعكوس (طبقة المطابقة)"
          data-testid="overlay-back-img"
          className="overlay-layer-img overlay-back-img"
          style={{
            opacity: opacity / 100,
            mixBlendMode: blendMode,
            transform: `translate(${offsetX}px, ${offsetY}px) scaleX(-1)`,
          }}
        />
        <span className="overlay-hud" dir="ltr">
          MIRRORED BACK • OPACITY {opacity}% • Δ({offsetX}px, {offsetY}px)
        </span>
      </div>

      <div className="overlay-controls">
        <label className="overlay-slider-row">
          <span>شفافية الوجه الخلفي المعكوس</span>
          <input
            type="range"
            min={0}
            max={100}
            value={opacity}
            aria-label="شفافية الوجه الخلفي"
            onChange={(e) => setOpacity(Number(e.target.value))}
          />
          <b dir="ltr">{opacity}%</b>
        </label>

        <div className="overlay-nudge-grid">
          <label className="overlay-slider-row">
            <span>إزاحة أفقية (X)</span>
            <input
              type="range"
              min={-20}
              max={20}
              value={offsetX}
              aria-label="إزاحة أفقية X"
              onChange={(e) => setOffsetX(Number(e.target.value))}
            />
            <b dir="ltr">{offsetX}px</b>
          </label>

          <label className="overlay-slider-row">
            <span>إزاحة رأسية (Y)</span>
            <input
              type="range"
              min={-20}
              max={20}
              value={offsetY}
              aria-label="إزاحة رأسية Y"
              onChange={(e) => setOffsetY(Number(e.target.value))}
            />
            <b dir="ltr">{offsetY}px</b>
          </label>
        </div>

        <div className="overlay-nudge-buttons" role="group" aria-label="تحريك دقيق للمحاذاة">
          <span>تحريك دقيق (1px):</span>
          <button type="button" aria-label="تحريك لليمين" onClick={() => nudgeX(1)}>
            <ArrowRight size={13} />
          </button>
          <button type="button" aria-label="تحريك لليسار" onClick={() => nudgeX(-1)}>
            <ArrowLeft size={13} />
          </button>
          <button type="button" aria-label="تحريك للأعلى" onClick={() => nudgeY(-1)}>
            <ArrowUp size={13} />
          </button>
          <button type="button" aria-label="تحريك للأسفل" onClick={() => nudgeY(1)}>
            <ArrowDown size={13} />
          </button>
        </div>
      </div>
    </div>
  );
}
