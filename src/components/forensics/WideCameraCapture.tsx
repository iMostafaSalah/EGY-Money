import { useEffect, useRef, useState } from 'react';
import { Camera, RotateCcw, X } from 'lucide-react';
import {
  BANKNOTE_CAPTURE_ASPECT,
  CAMERA_VIDEO_CONSTRAINTS,
  captureVideoFrameFile,
} from '@/services/cameraCapture';

interface WideCameraCaptureProps {
  title?: string;
  hint?: string;
  busy?: boolean;
  onCapture: (file: File) => void | Promise<void>;
  onClose: () => void;
}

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
 * Wide 2.1:1 camera capture used by both the Examiner and the audio assistant.
 * The preview frame, the guide brackets and the saved evidence all share the
 * same aspect ratio, so the banknote fills the photo with minimal desk clutter.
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
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setError('');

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
      setCapturing(false);
    }
  }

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

        <div
          className="camera-frame"
          style={{ aspectRatio: String(BANKNOTE_CAPTURE_ASPECT) }}
        >
          <video ref={videoRef} autoPlay playsInline muted />
          <div className="camera-guide" aria-hidden="true">
            <span className="corner c1" />
            <span className="corner c2" />
            <span className="corner c3" />
            <span className="corner c4" />
            <span className="camera-guide-label">2.1 : 1</span>
          </div>
          {!ready && !error && (
            <div className="camera-overlay-note" role="status">
              جارٍ تشغيل الكاميرا…
            </div>
          )}
        </div>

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
          تُقصّ الصورة على الإطار العريض تلقائيًا، ويُحفظ أصلها دون تعديل بعد الالتقاط.
        </small>
      </section>
    </div>
  );
}
