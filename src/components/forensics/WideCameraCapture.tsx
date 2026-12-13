import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, RotateCcw, ScanLine, X } from 'lucide-react';
import {
  BANKNOTE_CAPTURE_ASPECT,
  CAMERA_MAX_CAPTURE_WIDTH,
  CAMERA_VIDEO_CONSTRAINTS,
  captureVideoFrameFile,
  captureVideoFrameToCanvas,
} from '@/services/cameraCapture';
import {
  AUTO_SCAN_DETECTION_CONFIDENCE,
  AUTO_SCAN_INTERVAL_MS,
  computeAutoTightenRegion,
  createAutoScanState,
  evaluateAutoScanFrame,
  formatAutoScanBadge,
  measureFrameQuality,
  type AutoScanBox,
  type AutoScanCandidate,
  type AutoScanState,
} from '@/services/autoScanController';
import { detectBanknotesWithYolo } from '@/services/yoloOnnxDetector';

interface WideCameraCaptureProps {
  title?: string;
  hint?: string;
  busy?: boolean;
  onCapture: (file: File) => void | Promise<void>;
  onClose: () => void;
}

type CaptureMode = 'auto' | 'manual';

/** Small inference frame: fast enough to run every ~280 ms on a phone. */
const AUTO_SCAN_FRAME_WIDTH = 640;
/** Pause before the first frame so the preview can settle. */
const AUTO_SCAN_WARMUP_MS = 350;
/** After an auto capture, wait before re-arming so a stuck frame cannot loop. */
const AUTO_SCAN_REARM_MS = 1500;

const ERROR_MESSAGES: Record<string, string> = {
  NotAllowedError: 'لم نتمكن من الوصول للكاميرا. اسمح باستخدامها من إعدادات المتصفح ثم أعد المحاولة.',
  PermissionDeniedError: 'لم نتمكن من الوصول للكاميرا. اسمح باستخدامها من إعدادات المتصفح ثم أعد المحاولة.',
  NotFoundError: 'لم نجد كاميرا على هذا الجهاز. استخدم رفع صورة بدلًا من ذلك.',
  DevicesNotFoundError: 'لم نجد كاميرا على هذا الجهاز. استخدم رفع صورة بدلًا من ذلك.',
  NotReadableError: 'الكاميرا مشغولة بتطبيق آخر. أغلق التطبيق الآخر ثم أعد المحاولة.',
  TrackStartError: 'الكاميرا مشغولة بتطبيق آخر. أغلق التطبيق الآخر ثم أعد المحاولة.',
  OverconstrainedError: 'الكاميرا لا تدعم الدقة المطلوبة. أعد المحاولة أو استخدم رفع صورة.',
  SecurityError: 'المتصفح يمنع الكاميرا في هذه الصفحة. تأكد من فتح الموقع عبر HTTPS.',
};

/**
 * Capture the live wide frame with the exact same crop as manual capture, then
 * optionally tighten around the locked YOLO box (5% margin, no edge clipping).
 */
async function buildAutoCaptureFile(
  video: HTMLVideoElement,
  box: AutoScanBox | null,
): Promise<File | null> {
  const canvas = captureVideoFrameToCanvas(video, { maxWidth: CAMERA_MAX_CAPTURE_WIDTH });
  if (!canvas) return null;

  let source = canvas;
  const region = box ? computeAutoTightenRegion(box) : null;
  if (region) {
    const sx = Math.round(region.x * canvas.width);
    const sy = Math.round(region.y * canvas.height);
    const sw = Math.max(1, Math.min(canvas.width - sx, Math.round(region.w * canvas.width)));
    const sh = Math.max(1, Math.min(canvas.height - sy, Math.round(region.h * canvas.height)));
    const tight = document.createElement('canvas');
    tight.width = sw;
    tight.height = sh;
    const ctx = tight.getContext('2d');
    if (ctx) {
      ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
      source = tight;
    }
  }

  const blob = await new Promise<Blob | null>((resolve) => {
    source.toBlob(resolve, 'image/png');
  });
  if (!blob) return null;
  return new File([blob], `camera-auto-${Date.now()}.png`, { type: 'image/png' });
}

/**
 * Wide 2.1:1 camera capture used by both the Examiner and the audio assistant.
 * The preview frame, the guide brackets and the saved evidence all share the
 * same aspect ratio, so the banknote fills the photo with minimal desk clutter.
 *
 * Auto-Scan samples the YOLO detector on-device and only presses the shutter
 * after three consecutive stable frames; manual capture stays available at all
 * times and is the fallback whenever the detector is unavailable.
 */
export function WideCameraCapture({
  title = 'التقاط الدليل بالكاميرا',
  hint = 'ضع الورقة النقدية أفقيًا داخل الإطار العريض. اقترب حتى تملأ الورقة عرض الإطار مع هامش صغير.',
  busy = false,
  onCapture,
  onClose,
}: WideCameraCaptureProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mountedRef = useRef(true);
  const autoCaptureRef = useRef(false);
  const cooldownUntilRef = useRef(0);

  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<CaptureMode>('auto');
  const [scanState, setScanState] = useState<AutoScanState>(() => createAutoScanState());
  const scanStateRef = useRef<AutoScanState>(scanState);
  const [autoScanFailed, setAutoScanFailed] = useState(false);
  const [flash, setFlash] = useState(0);

  const resetScanState = useCallback(() => {
    const next = createAutoScanState();
    scanStateRef.current = next;
    setScanState(next);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setError('');
    setAutoScanFailed(false);
    const initialScan = createAutoScanState();
    scanStateRef.current = initialScan;
    setScanState(initialScan);

    async function openStream(): Promise<MediaStream> {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('CAMERA_UNSUPPORTED');
      }
      try {
        return await navigator.mediaDevices.getUserMedia(CAMERA_VIDEO_CONSTRAINTS);
      } catch (err) {
        // Some Android browsers reject the full 1920×1080 constraint set but
        // still deliver a usable rear-camera stream without explicit sizes.
        if (err instanceof DOMException && err.name === 'OverconstrainedError') {
          return await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: { facingMode: { ideal: 'environment' } },
          });
        }
        throw err;
      }
    }

    (async () => {
      try {
        const stream = await openStream();
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        const element = videoRef.current;
        if (!element) return;
        element.srcObject = stream;
        try {
          await element.play();
        } catch {
          /* Autoplay rejection is harmless; the user still sees the preview. */
        }
        if (!cancelled) setReady(true);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof Error && err.message === 'CAMERA_UNSUPPORTED') {
          setError('المتصفح لا يدعم الكاميرا. استخدم رفع صورة من جهازك.');
          return;
        }
        const name = err instanceof DOMException ? err.name : '';
        setError(
          ERROR_MESSAGES[name] ??
            'تعذر تشغيل الكاميرا. أعد المحاولة أو استخدم رفع صورة من جهازك.',
        );
      }
    })();

    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
  }, [attempt]);

  /** Reuses the manual pipeline, so auto and manual evidence stay identical. */
  const handleAutoCapture = useCallback(
    async (candidate: AutoScanCandidate) => {
      if (autoCaptureRef.current) return;
      autoCaptureRef.current = true;
      const element = videoRef.current;
      if (!element || !element.videoWidth) {
        autoCaptureRef.current = false;
        return;
      }

      setCapturing(true);
      setError('');
      try {
        navigator.vibrate?.(50);
      } catch {
        /* Vibration is a nicety; unsupported browsers must not break capture. */
      }
      setFlash(1);
      window.setTimeout(() => {
        if (mountedRef.current) setFlash(0);
      }, 360);

      try {
        const file = await buildAutoCaptureFile(element, candidate.box);
        if (!file) {
          setError('تعذر حفظ الصورة التلقائية. استخدم زر الالتقاط اليدوي.');
          return;
        }
        await onCapture(file);
      } catch {
        setError('تعذر إكمال الالتقاط التلقائي. استخدم زر الالتقاط اليدوي.');
      } finally {
        cooldownUntilRef.current = Date.now() + AUTO_SCAN_REARM_MS;
        if (mountedRef.current) {
          setCapturing(false);
          resetScanState();
        }
        autoCaptureRef.current = false;
      }
    },
    [onCapture, resetScanState],
  );

  useEffect(() => {
    if (mode !== 'auto' || !ready || capturing || busy) return;
    let cancelled = false;
    let timer: number | undefined;

    const schedule = (delay: number) => {
      if (cancelled) return;
      timer = window.setTimeout(() => void tick(), delay);
    };

    const tick = async () => {
      if (cancelled) return;
      const video = videoRef.current;
      if (!video || !video.videoWidth || document.hidden) {
        schedule(AUTO_SCAN_INTERVAL_MS);
        return;
      }

      try {
        const canvas = captureVideoFrameToCanvas(video, { maxWidth: AUTO_SCAN_FRAME_WIDTH });
        if (!canvas) {
          schedule(AUTO_SCAN_INTERVAL_MS);
          return;
        }
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const quality = ctx
          ? measureFrameQuality(ctx.getImageData(0, 0, canvas.width, canvas.height))
          : null;
        const result = await detectBanknotesWithYolo(canvas, {
          confidenceThreshold: AUTO_SCAN_DETECTION_CONFIDENCE,
        });
        if (cancelled) return;

        if (!result.available) {
          // The ONNX engine could not start (blocked asset, old browser, …).
          // Stop hammering it and let the user fall back to manual capture.
          setAutoScanFailed(true);
          resetScanState();
          return;
        }
        setAutoScanFailed(false);

        const next = evaluateAutoScanFrame(scanStateRef.current, {
          detections: result.detections,
          quality,
        });
        scanStateRef.current = next;
        setScanState(next);

        if (next.phase === 'locked') {
          const rearming = autoCaptureRef.current || Date.now() < cooldownUntilRef.current;
          if (next.justLocked && !rearming && next.candidate) {
            void handleAutoCapture(next.candidate);
            return;
          }
          // Locked during the cooldown window: start a fresh streak instead of
          // waiting for a lock transition that already passed.
          resetScanState();
        }
      } catch {
        /* A dropped frame must never break the preview; try again next tick. */
      }
      schedule(AUTO_SCAN_INTERVAL_MS);
    };

    schedule(AUTO_SCAN_WARMUP_MS);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [mode, ready, capturing, busy, attempt, handleAutoCapture, resetScanState]);

  async function handleCapture() {
    const element = videoRef.current;
    if (!element || !element.videoWidth) {
      setError('لم تصبح الكاميرا جاهزة بعد. انتظر لحظة ثم أعد المحاولة.');
      return;
    }
    setCapturing(true);
    setError('');
    try {
      const file = await captureVideoFrameFile(element);
      if (!file) {
        setError('تعذر حفظ الصورة. أعد المحاولة.');
        return;
      }
      await onCapture(file);
    } finally {
      if (mountedRef.current) {
        setCapturing(false);
        resetScanState();
      }
    }
  }

  function chooseMode(next: CaptureMode) {
    if (next === mode) return;
    setMode(next);
    resetScanState();
  }

  const showScanOverlay = mode === 'auto' && ready && !error && !autoScanFailed;
  const guideStateClass = mode === 'auto' ? `is-${scanState.phase}` : 'is-manual';
  const progressPercent = Math.round(scanState.progress * 100);
  const progressCount = Math.min(scanState.streak, scanState.required);
  const badge = mode === 'auto' ? formatAutoScanBadge(scanState.candidate) : '';

  return (
    <div className="modal-backdrop">
      <section
        className="modal camera-modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <button className="modal-close" aria-label="إغلاق الكاميرا" onClick={onClose}>
          <X size={20} />
        </button>
        <h2>{title}</h2>
        <p>{hint}</p>

        <div className="camera-mode-toggle" role="group" aria-label="طريقة الالتقاط">
          <button
            type="button"
            aria-pressed={mode === 'auto'}
            className={mode === 'auto' ? 'active' : ''}
            onClick={() => chooseMode('auto')}
          >
            <ScanLine size={14} /> مسح تلقائي (Auto)
          </button>
          <button
            type="button"
            aria-pressed={mode === 'manual'}
            className={mode === 'manual' ? 'active' : ''}
            onClick={() => chooseMode('manual')}
          >
            <Camera size={14} /> التقاط يدوي (Manual)
          </button>
        </div>

        <div
          className="camera-frame"
          style={{ aspectRatio: String(BANKNOTE_CAPTURE_ASPECT) }}
        >
          <video ref={videoRef} autoPlay playsInline muted />
          <div className={`camera-guide ${guideStateClass}`} aria-hidden="true">
            <span className="corner c1" />
            <span className="corner c2" />
            <span className="corner c3" />
            <span className="corner c4" />
            <span className="camera-guide-label">2.1 : 1</span>
          </div>

          {flash > 0 && <span key={flash} className="camera-shutter-flash" aria-hidden="true" />}

          {badge && (
            <span className={`camera-auto-pill ${scanState.phase}`} role="status">
              {badge}
            </span>
          )}

          {showScanOverlay && (
            <div className={`camera-auto-hint ${scanState.phase}`} aria-live="polite">
              <span className="camera-auto-hint-text">{scanState.hint}</span>
              {(scanState.phase === 'aligning' || scanState.phase === 'locked') &&
                progressCount > 0 && (
                  <span
                    className="camera-auto-progress"
                    role="progressbar"
                    aria-label="تثبيت الورقة النقدية"
                    aria-valuemin={0}
                    aria-valuemax={scanState.required}
                    aria-valuenow={progressCount}
                  >
                    <span className="camera-auto-progress-track">
                      <i style={{ width: `${progressPercent}%` }} />
                    </span>
                    <b>
                      {progressCount}/{scanState.required}
                    </b>
                  </span>
                )}
            </div>
          )}

          {!ready && !error && (
            <div className="camera-overlay-note" role="status">
              جارٍ تشغيل الكاميرا…
            </div>
          )}
        </div>

        {mode === 'auto' && autoScanFailed && (
          <div className="camera-auto-unavailable" role="status">
            المسح التلقائي غير متاح على هذا المتصفح. استخدم «التقاط الصورة» يدويًا.
          </div>
        )}

        {error && (
          <div className="error-message" role="alert">
            {error}
          </div>
        )}

        <div className="camera-actions">
          <button
            type="button"
            className="primary-button"
            disabled={!ready || capturing || busy}
            onClick={() => void handleCapture()}
          >
            <Camera size={18} />
            {capturing ? 'جارٍ الالتقاط…' : 'التقاط الصورة'}
          </button>
          {error && (
            <button
              type="button"
              className="secondary-button"
              onClick={() => setAttempt((value) => value + 1)}
            >
              <RotateCcw size={16} /> إعادة تشغيل الكاميرا
            </button>
          )}
        </div>
        <small className="camera-note">
          المسح التلقائي يثبّت اللقطة فقط باستخدام نموذج يعمل داخل جهازك، ولا يثبت الأصالة. تُقصّ
          الصورة على الإطار العريض تلقائيًا، ويُحفظ أصلها دون تعديل بعد الالتقاط.
        </small>
      </section>
    </div>
  );
}
