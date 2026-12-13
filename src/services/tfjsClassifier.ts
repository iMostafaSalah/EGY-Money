import { banknotes } from '@/data/cbeDatabase';
import { referenceManifest } from '@/data/referenceManifest';
import { computeStructuralSignature, computeVisualSignature, cosineSimilarity, cropCanvasToBanknote, euclideanDistance, nccSimilarity, type LightingMode } from './canvasForensics';
export const MODEL_URL = '/models/egp_currency_tfjs/model.json';
export const LABELS_URL = '/models/egp_currency_tfjs/labels.json';
export interface Classification { id: string; confidence: number; probabilities: { id: string; score: number }[]; source: 'model' | 'heuristic'; note: string; modelError?: string; engine?: 'yolo' | 'tfjs'; fallbackReason?: string; unrecognized?: boolean }
const KAGGLE_LABEL_MAP: Record<string, string> = {
  '100_p': '100-paper',
  '10_p': '10-polymer',
  '200_p': '200-paper',
  '20_p': '20-polymer',
  '50_p': '50-paper',
  '5_p': '5-paper',
};
interface ModelBundle { model: import('@tensorflow/tfjs').GraphModel; labels: string[]; inputSize: [number, number] }
let modelPromise: Promise<ModelBundle | null> | undefined;
function normalizeLabel(value: unknown): string {
  if (typeof value !== 'string') return '';
  return KAGGLE_LABEL_MAP[value] ?? value;
}
export function parseModelLabels(input: unknown): string[] {
  const source =
    input && typeof input === 'object' && !Array.isArray(input) && 'class_names' in input
      ? (input as { class_names?: unknown }).class_names
      : input;
  const raw = Array.isArray(source)
    ? source.map(normalizeLabel)
    : source && typeof source === 'object'
      ? Object.entries(source)
          .sort(([a], [b]) => Number(a) - Number(b))
          .map(([, v]) => normalizeLabel(v))
      : [];
  if(!raw.length || raw.some(v=>!v||!banknotes.some(b=>b.id===v)) || new Set(raw).size!==raw.length) throw new Error('labels.json must contain unique catalog IDs in model output order');
  return raw;
}
export function rgbToHsv(r:number,g:number,b:number): [number,number,number] {
  const max=Math.max(r,g,b),min=Math.min(r,g,b),delta=max-min;
  let h=0;if(delta){if(max===r)h=((g-b)/delta)%6;else if(max===g)h=(b-r)/delta+2;else h=(r-g)/delta+4;h=((h/6)%1+1)%1;}
  return [h,max?delta/max:0,max];
}
let lastModelError = '';
let refTemplatesPromise: Promise<{ id: string; signature: number[]; structuralSig: number[] }[]> | undefined;
function loadImageFromUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load ${url}`));
    img.src = url;
  });
}
async function getReferenceTemplates(): Promise<{ id: string; signature: number[]; structuralSig: number[] }[]> {
  if (typeof document === 'undefined' || !referenceManifest.length) return [];
  try {
    if (!document.createElement('canvas').getContext('2d')) return [];
  } catch {
    return [];
  }
  refTemplatesPromise ??= (async () => {
    const results = await Promise.all(
      referenceManifest.map(async (item) => {
        try {
          const img = await loadImageFromUrl(item.url);
          const c = document.createElement('canvas');
          const scale = Math.min(1, 256 / Math.max(1, img.naturalWidth, img.naturalHeight));
          c.width = Math.max(16, Math.round(img.naturalWidth * scale));
          c.height = Math.max(16, Math.round(img.naturalHeight * scale));
          const ctx = c.getContext('2d');
          if (!ctx) return null;
          ctx.drawImage(img, 0, 0, c.width, c.height);
          const cropped = cropCanvasToBanknote(c);
          const signature = computeVisualSignature(cropped);
          const structuralSig = computeStructuralSignature(cropped);
          return signature.length ? { id: item.id, signature, structuralSig } : null;
        } catch (err) {
          console.error(`[tfjsClassifier] Failed to load reference template ${item.url}:`, err);
          return null;
        }
      }),
    );
    const valid = results.filter((r): r is { id: string; signature: number[]; structuralSig: number[] } => r !== null);
    if (valid.length < referenceManifest.length) {
      console.error(
        `[tfjsClassifier] Loaded ${valid.length}/${referenceManifest.length} reference templates; missing templates may degrade paper-note classification.`,
      );
    }
    return valid;
  })();
  const loaded = await refTemplatesPromise;
  if (!loaded.length) refTemplatesPromise = undefined;
  return loaded;
}
export function computeReferenceScores(
  querySig: number[],
  templates: { id: string; signature: number[]; structuralSig?: number[] }[],
  structuralOnly = false,
): Record<string, number> | null {
  if (!querySig.length || !templates.length) return null;
  const maxById: Record<string, number> = {};
  for (const note of banknotes) maxById[note.id] = 0;
  for (const tpl of templates) {
    const targetSig = structuralOnly && tpl.structuralSig?.length ? tpl.structuralSig : tpl.signature;
    const ncc = nccSimilarity(querySig, targetSig);
    const cos = cosineSimilarity(querySig, targetSig);
    const euc = Math.exp(-euclideanDistance(querySig, targetSig) * 0.6);
    const sim = 0.55 * ncc + 0.25 * cos + 0.2 * euc;
    if (sim > (maxById[tpl.id] ?? 0)) maxById[tpl.id] = sim;
  }
  const expById: Record<string, number> = {};
  let sum = 0;
  for (const note of banknotes) {
    const e = Math.exp((maxById[note.id] ?? 0) * 22);
    expById[note.id] = e;
    sum += e;
  }
  if (!sum) return null;
  for (const note of banknotes) expById[note.id] = (expById[note.id] ?? 0) / sum;
  return expById;
}
async function getModel(): Promise<ModelBundle | null> {
  if (!modelPromise) {
    modelPromise = (async () => {
      try {
        lastModelError = '';
        const response = await fetch(MODEL_URL);
        const modelCt = response.headers.get('content-type') ?? '';
        if (!response.ok || !modelCt.includes('json')) {
          lastModelError = `model.json HTTP ${response.status} (${modelCt || 'unknown content-type'})`;
          console.error(`[tfjsClassifier] ${lastModelError} at ${MODEL_URL}`);
          return null;
        }
        const labelResponse = await fetch(LABELS_URL);
        const labelCt = labelResponse.headers.get('content-type') ?? '';
        if (!labelResponse.ok || !labelCt.includes('json')) {
          lastModelError = `labels.json HTTP ${labelResponse.status} (${labelCt || 'unknown content-type'})`;
          console.error(`[tfjsClassifier] ${lastModelError} at ${LABELS_URL}`);
          return null;
        }
        const labelJson: unknown=await labelResponse.json();
        const labels=parseModelLabels(labelJson);
        const rawSize=(labelJson && typeof labelJson === 'object' && 'input_size' in labelJson && Array.isArray((labelJson as {input_size?:unknown}).input_size)) ? (labelJson as {input_size:number[]}).input_size : [224,224];
        const inputSize: [number, number] = [Number(rawSize[0]) || 224, Number(rawSize[1]) || 224];
        const tf=await import('@tensorflow/tfjs');
        try {
          await tf.ready();
        } catch {
          await tf.setBackend('cpu');
          await tf.ready();
        }
        const model = await tf.loadGraphModel(MODEL_URL);
        return {model,labels,inputSize};
      } catch (err) {
        lastModelError = err instanceof Error ? err.message : String(err);
        console.error('[tfjsClassifier] TF.js model load failed, falling back to heuristic:', err);
        modelPromise = undefined;
        return null;
      }
    })();
  }
  const bundle = await modelPromise;
  if (!bundle) modelPromise = undefined;
  return bundle;
}
export async function classifyBanknoteWithTFJS(
  canvas: HTMLCanvasElement,
  options?: { lightingMode?: LightingMode; persistedId?: string | null; skipAutoCrop?: boolean },
): Promise<Classification> {
  const lightingMode = options?.lightingMode ?? 'standard';
  if (lightingMode === 'transmitted' && options?.persistedId) {
    const persisted = banknotes.find((b) => b.id === options.persistedId);
    if (persisted) {
      const probabilities = banknotes
        .map((b) => ({ id: b.id, score: b.id === persisted.id ? 0.92 : 0.08 / Math.max(1, banknotes.length - 1) }))
        .sort((a, b) => b.score - a.score);
      return {
        id: persisted.id,
        confidence: 0.92,
        probabilities,
        source: 'model',
        note: 'تم الحفاظ على الفئة المكتشفة من الوجه الأمامي/الخلفي دون تحيز إضاءة الخلفية.',
      };
    }
  }
  const targetCanvas = options?.skipAutoCrop ? canvas : cropCanvasToBanknote(canvas);
  const structuralOnly = lightingMode === 'transmitted';
  const querySig = structuralOnly ? computeStructuralSignature(targetCanvas) : computeVisualSignature(targetCanvas);
  const [bundle, refTemplates] = await Promise.all([getModel(), getReferenceTemplates()]);
  const refScores = computeReferenceScores(querySig, refTemplates, structuralOnly);
  let modelError = lastModelError;
  if(bundle && !structuralOnly){
    const {model,labels,inputSize}=bundle,tf=await import('@tensorflow/tfjs');const [h,w]=inputSize;
    const runInference = (): number[] => tf.tidy(()=>{
      // Keep float pixel values in [0, 255]; mobilenet_v2.preprocess_input (truediv 127.5 - 1) is baked into the GraphModel.
      const input=tf.image.resizeBilinear(tf.browser.fromPixels(targetCanvas),[h,w]).toFloat().expandDims(0);
      const out=model.predict(input);
      const tensor=Array.isArray(out)?out[0]:out instanceof tf.Tensor?out:Object.values(out)[0];
      if(!tensor)throw new Error('No model output');
      return Array.from(tensor.dataSync());
    });
    try{
      let scores: number[];
      try {
        scores = runInference();
      } catch (webglErr) {
        if (tf.getBackend() !== 'cpu') {
          await tf.setBackend('cpu');
          await tf.ready();
          scores = runInference();
        } else {
          throw webglErr;
        }
      }
      if(scores.length!==labels.length||scores.some(s=>!Number.isFinite(s)||s<0))throw new Error('Model must return nonnegative class scores matching labels');
      const tfMap: Record<string, number> = {};
      const tfTotal = scores.reduce((a, b) => a + b, 0);
      if (!tfTotal) throw new Error('Empty prediction');
      labels.forEach((id, i) => { tfMap[id] = (scores[i] ?? 0) / tfTotal; });
      const probabilities = (refScores
        ? banknotes.map((note) => {
            const tenRefSum = (refScores['10-paper'] ?? 0) + (refScores['10-polymer'] ?? 0) || 1;
            const twentyRefSum = (refScores['20-paper'] ?? 0) + (refScores['20-polymer'] ?? 0) || 1;
            const tfBase =
              note.id === '10-paper' || note.id === '10-polymer'
                ? (tfMap['10-polymer'] ?? 0) * ((refScores[note.id] ?? 0) / tenRefSum)
                : note.id === '20-paper' || note.id === '20-polymer'
                  ? (tfMap['20-polymer'] ?? 0) * ((refScores[note.id] ?? 0) / twentyRefSum)
                  : (tfMap[note.id] ?? 0);
            const score = 0.72 * (refScores[note.id] ?? 0) + 0.28 * tfBase;
            return { id: note.id, score };
          })
        : labels.map((id, i) => ({ id, score: (scores[i] ?? 0) / tfTotal }))
      ).sort((a, b) => b.score - a.score);
      const total=probabilities.reduce((a,b)=>a+b.score,0);if(!total)throw new Error('Empty prediction');for(const p of probabilities)p.score/=total;
      return {id:probabilities[0]!.id,confidence:probabilities[0]!.score,probabilities,source:'model',note:refScores?'تصنيف مدمج (TF.js + تشابه المراجع الثمانية)؛ ليس شهادة أصالة.':'تصنيف الفئة بالنموذج؛ ليس شهادة أصالة.'};
    }catch(err){
      modelError = err instanceof Error ? err.message : String(err);
      console.warn('TF.js inference failed, falling back to heuristic:', err);
    }
  }
  const ctx=targetCanvas.getContext('2d');if(!ctx)throw new Error('Canvas unavailable');const pixels=ctx.getImageData(0,0,targetCanvas.width,targetCanvas.height).data;
  let sinHue=0,cosHue=0,saturation=0,value=0,n=0,windowPixels=0,windowSamples=0;
  // Camera images cannot prove transparency. This bright, low-saturation zone is only a window-like cue.
  for(let i=0;i<pixels.length;i+=64){const r=(pixels[i]??0)/255,g=(pixels[i+1]??0)/255,b=(pixels[i+2]??0)/255;const [h,s,v]=rgbToHsv(r,g,b);sinHue+=Math.sin(h*2*Math.PI)*(s+0.1);cosHue+=Math.cos(h*2*Math.PI)*(s+0.1);saturation+=s;value+=v;n++;
    const pixel=i/4,x=(pixel%targetCanvas.width)/targetCanvas.width,y=Math.floor(pixel/targetCanvas.width)/targetCanvas.height;
    if(x>.08&&x<.31&&y>.15&&y<.85){windowSamples++;if((pixels[i+3]??255)<100||(s<.12&&v>.78))windowPixels++;}
  }
  const hue=((Math.atan2(sinHue,cosHue)/(2*Math.PI))%1+1)%1;saturation/=n;value/=n;const ratio=targetCanvas.width/targetCanvas.height,windowCue=windowSamples?windowPixels/windowSamples:0;
  const cx=saturation*Math.cos(hue*2*Math.PI),cy=saturation*Math.sin(hue*2*Math.PI);
  const probabilities=banknotes.map(note=>{const c=note.color,[h,s,v]=rgbToHsv(parseInt(c.slice(1,3),16)/255,parseInt(c.slice(3,5),16)/255,parseInt(c.slice(5,7),16)/255);
    const nx=s*Math.cos(h*2*Math.PI),ny=s*Math.sin(h*2*Math.PI);
    // In transmitted light mode, disable color-histogram weighting and rely on structural/aspect features
    const colorDist=structuralOnly?0:Math.hypot(cx-nx,cy-ny)*1.4+Math.abs(v-value)*.35;
    const ratioDist=Math.abs(ratio-note.width/note.height)*(structuralOnly?1.2:.6),polymerBonus=note.substrate==='polymer'&&windowCue>.25?.35:0;
    const hsvScore=Math.exp(-colorDist*4-ratioDist*4+polymerBonus);
    return{id:note.id,score:refScores?0.7*(refScores[note.id]??0)+0.3*hsvScore:hsvScore};}).sort((a,b)=>b.score-a.score);
  const total=probabilities.reduce((a,b)=>a+b.score,0);for(const p of probabilities)p.score/=total;
  const result: Classification = {
    id:probabilities[0]!.id,
    confidence:probabilities[0]!.score,
    probabilities,
    source:'heuristic',
    note:structuralOnly
      ?'تحليل بنيوي لإضاءة الخلفية (دون أوزان الألوان لتجنب تحيز الإضاءة).'
      :'تقدير HSV والأبعاد ومؤشر نافذة محتملة؛ غير معاير، ولا يثبت الشفافية أو الأصالة.',
  };
  if (modelError) result.modelError = modelError;
  return result;
}
