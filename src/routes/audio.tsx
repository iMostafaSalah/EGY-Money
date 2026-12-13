import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { AudioLines, Camera, Hand, Square, Sun, Upload, Volume2 } from 'lucide-react';
import {
  Limitations,
  routeHead,
  useVoice,
  VOICE_PERSONAS,
  type VoicePersonaId,
} from '@/components/forensics/shared';
import { banknotes } from '@/data/cbeDatabase';
import { getReferenceImages } from '@/data/referenceManifest';
import { WideCameraCapture } from '@/components/forensics/WideCameraCapture';
import { fetchReferenceFile } from '@/services/canvasForensics';
import { classifyBanknoteWithTFJS } from '@/services/tfjsClassifier';
import {
  detectBanknotesPreservingSingle,
  formatDetectedNotesAnnouncement,
  type DetectedNoteItem,
} from '@/services/multiBanknoteDetector';

export const Route = createFileRoute('/audio')({
  head: () =>
    routeHead(
      'مساعد ضعاف البصر',
      'واجهة ميسّرة للتعرف الإرشادي على فئة الورقة المصرية وقراءة النتيجة باللغة العربية.',
    ),
  component: AudioAssistantPage,
});

interface AudioCandidate {
  id: string;
  value: number;
  substrate: string;
  score: number;
}

interface AudioPrediction {
  id: string;
  value: number;
  substrate: string;
  confidence: number;
  source: 'model' | 'heuristic';
  engine: 'yolo' | 'tfjs';
  modelError?: string;
  previewUrl: string;
  message: string;
  headline: string;
  isMultiNote: boolean;
  totalEgp: number;
  notes: DetectedNoteItem[];
  top3: AudioCandidate[];
}

function drawFileToCanvas(file: File): Promise<{ canvas: HTMLCanvasElement; previewUrl: string }> {
  if (!file.type.startsWith('image/')) {
    return Promise.reject(new Error('اختر صورة PNG أو JPEG أو WebP صالحة.'));
  }
  const previewUrl = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 768;
      const scale = Math.min(1, maxDim / Math.max(1, img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(16, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(16, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(previewUrl);
        reject(new Error('المتصفح لا يدعم معالجة الصور عبر Canvas.'));
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve({ canvas, previewUrl });
    };
    img.onerror = () => {
      URL.revokeObjectURL(previewUrl);
      reject(new Error('تعذر قراءة الصورة. تأكد من سلامة الملف.'));
    };
    img.src = previewUrl;
  });
}

function AudioAssistantPage() {
  const {
    speak,
    stopSpeech,
    available,
    arabicVoices,
    selectedPersona,
    setSelectedPersona,
    selectedVoiceName,
    setSelectedVoiceName,
    speechRate,
    setSpeechRate,
  } = useVoice();
  const [result, setResult] = useState<AudioPrediction | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [activeRefId, setActiveRefId] = useState<string | null>(null);
  const [multiNoteMode, setMultiNoteMode] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const previewRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    };
  }, []);

  function triggerHaptic() {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(40);
      }
    } catch {
      /* Ignore vibration restrictions */
    }
  }

  async function runPrediction(file: File, refId: string | null = null) {
    setBusy(true);
    setError('');
    setActiveRefId(refId);
    if (previewRef.current) {
      URL.revokeObjectURL(previewRef.current);
      previewRef.current = null;
    }
    setResult(null);

    try {
      const { canvas, previewUrl } = await drawFileToCanvas(file);
      previewRef.current = previewUrl;

      // Single-note quick-test buttons always run exact direct classification
      if (refId) {
        const classification = await classifyBanknoteWithTFJS(canvas);
        const matched = banknotes.find((b) => b.id === classification.id);
        if (!matched) throw new Error('تعذر مطابقة الفئة في قاعدة البيانات.');
        const isPolymer = matched.substrate === 'polymer';
        const substrate = isPolymer ? 'بوليمر' : 'ورقي';
        const tactileTip = isPolymer
          ? 'تأكد من النقاط البارزة بطريقة برايل على حافة الورقة البوليمر والنافذة الشفافة.'
          : 'تأكد من ملمس الطباعة البارزة والعلامة المائية باللمس أو بمساعدة شخص موثوق.';
        const message = `الفئة المحتملة ${matched.value} جنيه مصري، ${substrate}. هذا تقدير بصري إرشادي. ${tactileTip}`;
        const top3: AudioCandidate[] = classification.probabilities.slice(0, 3).map((p) => {
          const note = banknotes.find((b) => b.id === p.id);
          return {
            id: p.id,
            value: note?.value ?? 0,
            substrate: note?.substrate === 'polymer' ? 'بوليمر' : 'ورقي',
            score: p.score,
          };
        });
        setResult({
          id: classification.id,
          value: matched.value,
          substrate,
          confidence: classification.confidence,
          source: classification.source,
          engine: 'tfjs',
          ...(classification.modelError ? { modelError: classification.modelError } : {}),
          previewUrl,
          message,
          headline: `${matched.value} جنيه مصري — ${substrate}`,
          isMultiNote: false,
          totalEgp: matched.value,
          notes: [],
          top3,
        });
        speak(message);
        return;
      }

      const detected = await detectBanknotesPreservingSingle(canvas, {
        forceMultiNote: multiNoteMode,
      });
      const primary = detected.notes[0];
      if (!primary) {
        throw new Error('تعذر مطابقة الفئة في قاعدة البيانات.');
      }

      if (detected.isMultiNote) {
        const announcement = formatDetectedNotesAnnouncement(detected.notes);
        const message = `${announcement}. هذا تقدير بصري إرشادي.`;
        setResult({
          id: primary.id,
          value: detected.totalEgp,
          substrate: `${detected.notes.length} عملات`,
          confidence: primary.confidence,
          source: primary.source,
          engine: primary.engine,
          ...(primary.modelError ? { modelError: primary.modelError } : {}),
          previewUrl,
          message,
          headline: announcement,
          isMultiNote: true,
          totalEgp: detected.totalEgp,
          notes: detected.notes,
          top3: primary.top3,
        });
        speak(message);
      } else {
        const isPolymer = primary.substrate === 'بوليمر';
        const tactileTip = isPolymer
          ? 'تأكد من النقاط البارزة بطريقة برايل على حافة الورقة البوليمر والنافذة الشفافة.'
          : 'تأكد من ملمس الطباعة البارزة والعلامة المائية باللمس أو بمساعدة شخص موثوق.';
        const message = `الفئة المحتملة ${primary.value} جنيه مصري، ${primary.substrate}. هذا تقدير بصري إرشادي. ${tactileTip}`;
        setResult({
          id: primary.id,
          value: primary.value,
          substrate: primary.substrate,
          confidence: primary.confidence,
          source: primary.source,
          engine: primary.engine,
          ...(primary.modelError ? { modelError: primary.modelError } : {}),
          previewUrl,
          message,
          headline: `${primary.value} جنيه مصري — ${primary.substrate}`,
          isMultiNote: false,
          totalEgp: primary.value,
          notes: detected.notes,
          top3: primary.top3,
        });
        speak(message);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'تعذر التعرف على الصورة. أعد المحاولة بصورة أوضح.';
      setError(msg);
      speak(msg);
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickReference(banknoteId: string) {
    const ref = getReferenceImages(banknoteId)[0];
    if (!ref) return;
    setError('');
    try {
      const file = await fetchReferenceFile(ref.url, ref.filename);
      await runPrediction(file, banknoteId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذر تحميل الصورة المرجعية.');
    }
  }

  return (
    <div>
      <section className="panel audio-panel">
        <div className="audio-orb">
          <AudioLines size={40} />
        </div>
        <h2>مساعد ضعاف البصر</h2>
        <p>
          ارفع أو التقط صورة لورقة نقدية واحدة، ويقرأ المساعد الفئة المحتملة باللغة العربية الواضحة. هذه
          الميزة مساعدة إرشادية، وليست بديلاً عن التحقق اللمسي أو البنكي.
        </p>

        {available && (
          <div className="audio-voice-controls low-vision-controls" role="region" aria-label="إعدادات الصوت">
            <label>
              <span>اختيار الصوت (Voice)</span>
              <select
                aria-label="اختيار الصوت"
                className="low-vision-select"
                value={selectedPersona}
                onChange={(e) => {
                  triggerHaptic();
                  const next = e.target.value as VoicePersonaId;
                  setSelectedPersona(next);
                  speak('أهلاً بك في مساعد مليونير الصوتي', next);
                }}
              >
                {VOICE_PERSONAS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            {arabicVoices.length > 0 && (
              <label>
                <span>صوت النظام المفضل</span>
                <select
                  aria-label="صوت النظام المفضل"
                  className="low-vision-select"
                  value={selectedVoiceName}
                  onChange={(e) => setSelectedVoiceName(e.target.value)}
                >
                  <option value="">تلقائي حسب الشخصية</option>
                  {arabicVoices.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              <span>سرعة النطق</span>
              <select
                aria-label="سرعة النطق"
                className="low-vision-select"
                value={String(speechRate)}
                onChange={(e) => setSpeechRate(Number(e.target.value))}
              >
                <option value="0.75">بطيء (0.75x)</option>
                <option value="0.9">طبيعي (0.9x)</option>
                <option value="1.1">سريع (1.1x)</option>
              </select>
            </label>
            <button
              type="button"
              className="secondary-button low-vision-test-voice"
              onClick={() => {
                triggerHaptic();
                speak('أهلاً بك في مساعد مليونير الصوتي');
              }}
            >
              <Volume2 size={20} /> تجربة الصوت (Test Voice)
            </button>
          </div>
        )}

        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          aria-label="اختيار صورة للمساعد الصوتي"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void runPrediction(f, null);
            e.target.value = '';
          }}
        />

        <button
          type="button"
          className="primary-button low-vision-action"
          disabled={busy}
          onClick={() => {
            triggerHaptic();
            inputRef.current?.click();
          }}
        >
          <Upload size={26} />
          {busy ? 'جارٍ التعرف على الفئة…' : 'التقاط أو اختيار صورة العملة'}
        </button>

        <button
          type="button"
          className="secondary-button low-vision-action"
          disabled={busy}
          onClick={() => {
            triggerHaptic();
            setCameraOpen(true);
          }}
        >
          <Camera size={24} />
          التقاط صورة العملة بالكاميرا (إطار عريض)
        </button>

        <div className="multi-mode-row">
          <button
            type="button"
            className={`secondary-button multi-mode-toggle ${multiNoteMode ? 'active' : ''}`}
            aria-pressed={multiNoteMode}
            onClick={() => {
              triggerHaptic();
              setMultiNoteMode((v) => !v);
            }}
          >
            وضع تعدد العملات (Multi-Note Mode): {multiNoteMode ? 'مفعّل' : 'تلقائي'}
          </button>
        </div>

        <div className="ref-quick-block">
          <span>تجربة سريعة من المجلدات المرجعية (8 فئات):</span>
          <div className="ref-quick-grid">
            {banknotes.map((b) => {
              const ref = getReferenceImages(b.id)[0];
              if (!ref) return null;
              return (
                <button
                  key={b.id}
                  type="button"
                  disabled={busy}
                  aria-pressed={activeRefId === b.id}
                  className={activeRefId === b.id ? 'active' : ''}
                  onClick={() => void handleQuickReference(b.id)}
                >
                  {b.value} {b.substrate === 'polymer' ? 'بوليمر' : 'ورقي'}
                </button>
              );
            })}
          </div>
        </div>

        {!available && (
          <p>القراءة الصوتية تعتمد على دعم المتصفح وتوفر صوت عربي. تبقى النتيجة مكتوبة وواضحة.</p>
        )}

        {error && (
          <div role="alert" className="error-message">
            {error}
          </div>
        )}

        {result && (
          <div className="audio-result" aria-live="polite">
            <img
              src={result.previewUrl}
              alt="معاينة العملة المرفوعة"
              className="audio-preview-img"
            />
            <span className={`audio-engine-badge ${result.source}`}>
              {result.source === 'model'
                ? result.engine === 'yolo'
                  ? 'نموذج YOLO ONNX'
                  : 'نموذج TF.js + المراجع'
                : 'التحليل البصري'}
              : {Math.round(result.confidence * 100)}%
            </span>
            {result.modelError && (
              <div className="error-message" role="status">
                تعذر تشغيل نموذج TF.js: {result.modelError}
              </div>
            )}
            <strong className="low-vision-headline">{result.headline}</strong>
            <span>
              {result.isMultiNote
                ? `تم رصد ${result.notes.length} عملات • الإجمالي: ${result.totalEgp} جنيه`
                : 'فئة محتملة (تقدير بصري إرشادي)'}
            </span>
            {result.isMultiNote ? (
              <div className="audio-multi-list" aria-label="العملات المكتشفة">
                {result.notes.map((n, idx) => (
                  <div key={`${n.id}-${idx}`}>
                    <div className="audio-multi-item-left">
                      {n.cropUrl && (
                        <img
                          src={n.cropUrl}
                          alt={`عملة رقم ${idx + 1}`}
                          className="audio-crop-thumb"
                        />
                      )}
                      <span>
                        عملة #{idx + 1}: {n.value} جنيه ({n.substrate})
                      </span>
                    </div>
                    <b dir="ltr">{Math.round(n.confidence * 100)}%</b>
                  </div>
                ))}
              </div>
            ) : (
              <div className="audio-probs" aria-label="أعلى 3 احتمالات">
                {result.top3.map((p) => (
                  <div key={p.id}>
                    <span>
                      {p.value} جنيه ({p.substrate})
                    </span>
                    <b dir="ltr">{(p.score * 100).toFixed(1)}%</b>
                  </div>
                ))}
              </div>
            )}
            <p>{result.message}</p>
            <div className="audio-actions-row low-vision-actions-row">
              <button
                type="button"
                className="secondary-button low-vision-action"
                onClick={() => {
                  triggerHaptic();
                  speak(result.message);
                }}
              >
                <Volume2 size={24} /> إعادة القراءة صوتياً
              </button>
              <button
                type="button"
                className="secondary-button low-vision-action"
                onClick={() => {
                  triggerHaptic();
                  stopSpeech();
                }}
              >
                <Square size={22} /> إيقاف الصوت
              </button>
            </div>
          </div>
        )}

        {!result && (
          <button
            type="button"
            className="secondary-button low-vision-action"
            onClick={() => {
              triggerHaptic();
              stopSpeech();
            }}
          >
            <Square size={22} /> إيقاف الصوت
          </button>
        )}

        <div className="audio-guidance">
          <div>
            <Camera size={24} />
            <h3>ثبّت الكاميرا</h3>
            <p>صوّر الورقة كاملة، بشكل مستقيم ودون أصابع تغطيها.</p>
          </div>
          <div>
            <Sun size={24} />
            <h3>اختر ضوءًا مناسبًا</h3>
            <p>تجنب الفلاش المباشر والظلال والانعكاسات.</p>
          </div>
          <div>
            <Hand size={24} />
            <h3>أكمل باللمس</h3>
            <p>النقاط البارزة والملمس ضروريان؛ لا تكفي الصورة وحدها.</p>
          </div>
        </div>
      </section>
      <Limitations />
      {cameraOpen && (
        <WideCameraCapture
          title="التقاط صورة العملة بالكاميرا"
          hint="ضع الورقة النقدية أفقيًا داخل الإطار العريض، واقترب حتى تملأ الورقة العرض مع هامش صغير."
          busy={busy}
          onClose={() => setCameraOpen(false)}
          onCapture={async (file) => {
            setCameraOpen(false);
            await runPrediction(file, null);
          }}
        />
      )}
    </div>
  );
}
