export type LightingMode = 'standard' | 'transmitted' | 'uv';
export interface ImageMetrics { sharpness: number; luminance: number; glare: number; aspectRatio: number; variance: number; skewness: number; kurtosis: number; entropy: number; moire: number; quality: 'good' | 'poor' }
export interface Evidence { original: string; hash: string; canvas: HTMLCanvasElement; elaCanvas?: HTMLCanvasElement; metrics: ImageMetrics; edges: string; luminanceMap: string; ela: string; name: string; synthetic: boolean; lightingMode: LightingMode }
export async function hashFile(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('');
}
export function fftMagnitude(values: number[]): number[] {
  const n = values.length;
  if (!n || (n & (n - 1))) throw new Error('FFT requires a power-of-two length');
  const re = values.slice(), im = Array<number>(n).fill(0);
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { const a = re[i] ?? 0; re[i] = re[j] ?? 0; re[j] = a; } }
  for (let size = 2; size <= n; size *= 2) for (let start = 0; start < n; start += size) for (let j = 0; j < size / 2; j++) {
    const angle = -2 * Math.PI * j / size, c = Math.cos(angle), s = Math.sin(angle), a = start + j, b = a + size / 2;
    const tr = c * (re[b] ?? 0) - s * (im[b] ?? 0), ti = s * (re[b] ?? 0) + c * (im[b] ?? 0);
    re[b] = (re[a] ?? 0) - tr; im[b] = (im[a] ?? 0) - ti; re[a] = (re[a] ?? 0) + tr; im[a] = (im[a] ?? 0) + ti;
  }
  return re.map((v, i) => Math.hypot(v, im[i] ?? 0));
}
export interface BanknoteBounds { x: number; y: number; width: number; height: number; cropped: boolean }
export function detectBanknoteBounds(data: Uint8ClampedArray, width: number, height: number): BanknoteBounds {
  if (width < 32 || height < 32) return { x: 0, y: 0, width, height, cropped: false };
  // Sample outer 3% border to estimate background color
  const borderSamples: [number, number, number][] = [];
  const bx = Math.max(2, Math.floor(width * 0.03));
  const by = Math.max(2, Math.floor(height * 0.03));
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      if (x < bx || x >= width - bx || y < by || y >= height - by) {
        const i = (y * width + x) * 4;
        borderSamples.push([data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0]);
      }
    }
  }
  if (!borderSamples.length) return { x: 0, y: 0, width, height, cropped: false };
  const bg = borderSamples.reduce<[number, number, number]>(
    (acc, p) => [acc[0] + p[0], acc[1] + p[1], acc[2] + p[2]],
    [0, 0, 0],
  ).map((v) => v / borderSamples.length) as [number, number, number];
  const bgVar = borderSamples.reduce((acc, p) => acc + Math.hypot(p[0] - bg[0], p[1] - bg[1], p[2] - bg[2]), 0) / borderSamples.length;
  // Only crop when the outer border is reasonably uniform (e.g. table/desk/mat)
  if (bgVar > 38) return { x: 0, y: 0, width, height, cropped: false };

  const rowActive = new Int32Array(height);
  const colActive = new Int32Array(width);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const dist = Math.hypot((data[i] ?? 0) - bg[0], (data[i + 1] ?? 0) - bg[1], (data[i + 2] ?? 0) - bg[2]);
      if (dist > 28) {
        rowActive[y] = (rowActive[y] ?? 0) + 1;
        colActive[x] = (colActive[x] ?? 0) + 1;
      }
    }
  }
  const minRowPx = Math.max(4, Math.floor(width * 0.08));
  const minColPx = Math.max(4, Math.floor(height * 0.08));
  let minY = 0, maxY = height - 1, minX = 0, maxX = width - 1;
  while (minY < height && (rowActive[minY] ?? 0) < minRowPx) minY++;
  while (maxY > minY && (rowActive[maxY] ?? 0) < minRowPx) maxY--;
  while (minX < width && (colActive[minX] ?? 0) < minColPx) minX++;
  while (maxX > minX && (colActive[maxX] ?? 0) < minColPx) maxX--;

  const cw = maxX - minX + 1;
  const ch = maxY - minY + 1;
  const areaRatio = (cw * ch) / (width * height);
  if (cw < width * 0.25 || ch < height * 0.2 || areaRatio > 0.88) {
    return { x: 0, y: 0, width, height, cropped: false };
  }
  const padX = Math.round(cw * 0.02);
  const padY = Math.round(ch * 0.02);
  const x = Math.max(0, minX - padX);
  const y = Math.max(0, minY - padY);
  const rw = Math.min(width - x, cw + padX * 2);
  const rh = Math.min(height - y, ch + padY * 2);
  return { x, y, width: rw, height: rh, cropped: true };
}
export function cropCanvasToBanknote(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const bounds = detectBanknoteBounds(data, canvas.width, canvas.height);
  if (!bounds.cropped) return canvas;
  const out = document.createElement('canvas');
  out.width = bounds.width;
  out.height = bounds.height;
  out.getContext('2d')?.drawImage(canvas, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, bounds.width, bounds.height);
  return out;
}
export function computeVisualSignature(canvas: HTMLCanvasElement): number[] {
  const w = 64, h = 32;
  let data: Uint8ClampedArray;
  let sw = w, sh = h;
  try {
    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    const ctx = tmp.getContext('2d');
    if (!ctx) throw new Error('no 2d');
    ctx.drawImage(canvas, 0, 0, w, h);
    data = ctx.getImageData(0, 0, w, h).data;
  } catch {
    const fallbackCtx = canvas.getContext('2d');
    if (!fallbackCtx) return [];
    sw = canvas.width;
    sh = canvas.height;
    data = fallbackCtx.getImageData(0, 0, sw, sh).data;
  }
  const features: number[] = [];
  // 8x4 spatial RGB + HSV + edge grid (32 cells * 4 = 128 features)
  const gx = 8, gy = 4, cw = sw / gx, ch = sh / gy;
  for (let cy = 0; cy < gy; cy++) {
    for (let cx = 0; cx < gx; cx++) {
      let sumR = 0, sumG = 0, sumB = 0, sumX = 0, sumY = 0, cnt = 0;
      const y0 = Math.floor(cy * ch), y1 = Math.floor((cy + 1) * ch);
      const x0 = Math.floor(cx * cw), x1 = Math.floor((cx + 1) * cw);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * sw + x) * 4;
          const r = (data[i] ?? 0) / 255, g = (data[i + 1] ?? 0) / 255, b = (data[i + 2] ?? 0) / 255;
          const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
          let hue = 0;
          if (d) {
            if (max === r) hue = ((g - b) / d) % 6;
            else if (max === g) hue = (b - r) / d + 2;
            else hue = (r - g) / d + 4;
            hue = ((hue / 6) % 1 + 1) % 1;
          }
          const sat = max ? d / max : 0;
          sumR += r;
          sumG += g;
          sumB += b;
          sumX += sat * Math.cos(hue * 2 * Math.PI);
          sumY += sat * Math.sin(hue * 2 * Math.PI);
          cnt++;
        }
      }
      const inv = 1 / Math.max(1, cnt);
      features.push(sumR * inv, sumG * inv, sumB * inv, sumX * inv, sumY * inv);
    }
  }
  const aspect = Math.min(3.5, Math.max(0.5, canvas.width / Math.max(1, canvas.height))) / 3.5;
  features.push(aspect);
  // Normalized 12-bin hue histogram across the whole banknote
  const hueBins = Array<number>(12).fill(0);
  let totalPx = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = (data[i] ?? 0) / 255, g = (data[i + 1] ?? 0) / 255, b = (data[i + 2] ?? 0) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (d > 0.05) {
      let hue = 0;
      if (max === r) hue = ((g - b) / d) % 6;
      else if (max === g) hue = (b - r) / d + 2;
      else hue = (r - g) / d + 4;
      hue = ((hue / 6) % 1 + 1) % 1;
      const bin = Math.min(11, Math.floor(hue * 12));
      hueBins[bin] = (hueBins[bin] ?? 0) + 1;
      totalPx++;
    }
  }
  const norm = totalPx || 1;
  for (const count of hueBins) features.push((count / norm) * 2.0);
  return features;
}
export function computeStructuralSignature(canvas: HTMLCanvasElement): number[] {
  const w = 64, h = 32;
  let data: Uint8ClampedArray;
  let sw = w, sh = h;
  try {
    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    const ctx = tmp.getContext('2d');
    if (!ctx) throw new Error('no 2d');
    ctx.drawImage(canvas, 0, 0, w, h);
    data = ctx.getImageData(0, 0, w, h).data;
  } catch {
    const fallbackCtx = canvas.getContext('2d');
    if (!fallbackCtx) return [];
    sw = canvas.width;
    sh = canvas.height;
    data = fallbackCtx.getImageData(0, 0, sw, sh).data;
  }
  const features: number[] = [];
  const gx = 8, gy = 4, cw = sw / gx, ch = sh / gy;
  for (let cy = 0; cy < gy; cy++) {
    for (let cx = 0; cx < gx; cx++) {
      let edgeSum = 0, lumSum = 0, cnt = 0;
      const y0 = Math.floor(cy * ch), y1 = Math.floor((cy + 1) * ch);
      const x0 = Math.floor(cx * cw), x1 = Math.floor((cx + 1) * cw);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * sw + x) * 4;
          const lum = (0.299 * (data[i] ?? 0) + 0.587 * (data[i + 1] ?? 0) + 0.114 * (data[i + 2] ?? 0)) / 255;
          lumSum += lum;
          if (x + 1 < sw && y + 1 < sh) {
            const rx = (y * sw + x + 1) * 4;
            const dy = ((y + 1) * sw + x) * 4;
            const lumR = (0.299 * (data[rx] ?? 0) + 0.587 * (data[rx + 1] ?? 0) + 0.114 * (data[rx + 2] ?? 0)) / 255;
            const lumD = (0.299 * (data[dy] ?? 0) + 0.587 * (data[dy + 1] ?? 0) + 0.114 * (data[dy + 2] ?? 0)) / 255;
            edgeSum += Math.hypot(lum - lumR, lum - lumD);
          }
          cnt++;
        }
      }
      const inv = 1 / Math.max(1, cnt);
      features.push(edgeSum * inv * 4, lumSum * inv);
    }
  }
  features.push(Math.min(3.5, Math.max(0.5, canvas.width / Math.max(1, canvas.height))) / 3.5);
  return features;
}
export function nccSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (!len) return 0;
  let meanA = 0, meanB = 0;
  for (let i = 0; i < len; i++) {
    meanA += a[i] ?? 0;
    meanB += b[i] ?? 0;
  }
  meanA /= len;
  meanB /= len;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < len; i++) {
    const da = (a[i] ?? 0) - meanA;
    const db = (b[i] ?? 0) - meanB;
    dot += da * db;
    na += da * da;
    nb += db * db;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom ? Math.max(0, dot / denom) : 0;
}
export function euclideanDistance(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (!len) return Infinity;
  let sum = 0;
  for (let i = 0; i < len; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    sum += d * d;
  }
  return Math.sqrt(sum);
}
export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (!len) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < len; i++) {
    const va = a[i] ?? 0, vb = b[i] ?? 0;
    dot += va * vb;
    na += va * va;
    nb += vb * vb;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom ? dot / denom : 0;
}
export async function fetchReferenceFile(url: string, filename: string): Promise<File> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`تعذر تحميل العينة المرجعية (${res.status})`);
  const blob = await res.blob();
  const type = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
  return new File([blob], filename, { type });
}
export function pixelStatistics(gray: number[]) {
  const n = gray.length || 1, mean = gray.reduce((a, b) => a + b, 0) / n;
  let m2 = 0, m3 = 0, m4 = 0; const hist = Array<number>(256).fill(0);
  for (const value of gray) { const d = value - mean; m2 += d ** 2; m3 += d ** 3; m4 += d ** 4; const bin = Math.max(0, Math.min(255, Math.round(value))); hist[bin] = (hist[bin] ?? 0) + 1; }
  const variance = m2 / n, std = Math.sqrt(variance);
  return { mean, variance, skewness: std ? m3 / n / std ** 3 : 0, kurtosis: variance ? m4 / n / variance ** 2 : 0, entropy: hist.reduce((a, h) => h ? a - (h / n) * Math.log2(h / n) : a, 0) };
}
function imageFromUrl(url: string): Promise<HTMLImageElement> { return new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error('تعذر قراءة الصورة. اختر ملف صورة صالحًا.')); image.src = url; }); }
export async function processEvidence(file: File, synthetic = false, lightingMode: LightingMode = 'standard'): Promise<Evidence> {
  if (!file.type.startsWith('image/')) throw new Error('اختر صورة PNG أو JPEG أو WebP. الفيديو متاح عبر التقاط إطار بالكاميرا.');
  if (file.size > 20 * 1024 * 1024) throw new Error('حجم الصورة الأقصى 20 ميجابايت.');
  const original = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file); });
  const image = await imageFromUrl(original), canvas = document.createElement('canvas');
  if (image.naturalWidth * image.naturalHeight > 50_000_000) throw new Error('دقة الصورة كبيرة جدًا. استخدم صورة أصغر من 50 ميجابكسل.');
  const scale = Math.min(1, 768 / image.naturalWidth, 768 / image.naturalHeight);
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('المتصفح لا يدعم تحليل الصور.');
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height); const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const gray: number[] = []; let glare = 0;
  for (let i = 0; i < data.length; i += 4) { const v = .299 * (data[i] ?? 0) + .587 * (data[i + 1] ?? 0) + .114 * (data[i + 2] ?? 0); gray.push(v); if (v > 245) glare++; }
  const stats = pixelStatistics(gray), lap: number[] = []; const edgeCanvas = document.createElement('canvas'), lightCanvas = document.createElement('canvas');
  edgeCanvas.width = lightCanvas.width = canvas.width; edgeCanvas.height = lightCanvas.height = canvas.height;
  const ec = edgeCanvas.getContext('2d')!, lc = lightCanvas.getContext('2d')!, ed = ec.createImageData(canvas.width, canvas.height), ld = lc.createImageData(canvas.width, canvas.height);
  const at = (x: number, y: number) => gray[y * canvas.width + x] ?? 0;
  for (let y = 1; y < canvas.height - 1; y++) for (let x = 1; x < canvas.width - 1; x++) {
    const i = y * canvas.width + x, v = at(x, y), l = at(x-1,y)+at(x+1,y)+at(x,y-1)+at(x,y+1)-4*v; lap.push(l);
    const gx = -at(x-1,y-1)+at(x+1,y-1)-2*at(x-1,y)+2*at(x+1,y)-at(x-1,y+1)+at(x+1,y+1);
    const gy = -at(x-1,y-1)-2*at(x,y-1)-at(x+1,y-1)+at(x-1,y+1)+2*at(x,y+1)+at(x+1,y+1);
    const edge = Math.min(255, Math.hypot(gx, gy)); ed.data.set([edge * .2, edge, Math.min(255, edge * .8 + 30), 255], i * 4);
    ld.data.set([v, v * .62, 255 - v, 255], i * 4);
  }
  ec.putImageData(ed, 0, 0); lc.putImageData(ld, 0, 0);
  let moire = 0;
  for (const fraction of [.25, .5, .75]) {
    const y = Math.min(canvas.height-1, Math.floor(canvas.height * fraction)); const row = Array.from({length:256}, (_, x) => at(Math.min(canvas.width-1, Math.floor(x * canvas.width / 256)), y));
    const mean = row.reduce((a,b) => a+b,0)/256; const f = fftMagnitude(row.map((v,i) => (v-mean)*(.5-.5*Math.cos(2*Math.PI*i/255))));
    const high = f.slice(12,128), total = high.reduce((a,b)=>a+b,0); moire += total ? Math.max(...high)/total : 0;
  }
  moire /= 3; const sharpness = pixelStatistics(lap).variance;
  // ELA reflects JPEG recompression differences, not proof of editing or forgery.
  const jpeg = await imageFromUrl(canvas.toDataURL('image/jpeg', .85)), jpegCanvas = document.createElement('canvas'); jpegCanvas.width = canvas.width; jpegCanvas.height = canvas.height;
  const jc = jpegCanvas.getContext('2d')!; jc.drawImage(jpeg,0,0); const jd = jc.getImageData(0,0,canvas.width,canvas.height); for(let i=0;i<data.length;i+=4){ jd.data[i]=Math.min(255,Math.abs((data[i]??0)-(jd.data[i]??0))*12); jd.data[i+1]=Math.min(255,Math.abs((data[i+1]??0)-(jd.data[i+1]??0))*12); jd.data[i+2]=Math.min(255,Math.abs((data[i+2]??0)-(jd.data[i+2]??0))*12); } jc.putImageData(jd,0,0);
  return { original, hash: await hashFile(file), canvas, elaCanvas: jpegCanvas, metrics: { sharpness, luminance: stats.mean, glare: glare / gray.length * 100, aspectRatio: image.naturalWidth/image.naturalHeight, variance: stats.variance, skewness: stats.skewness, kurtosis: stats.kurtosis, entropy: stats.entropy, moire, quality: sharpness < 65 || stats.mean < 45 || stats.mean > 225 || glare / gray.length > .22 ? 'poor' : 'good' }, edges: edgeCanvas.toDataURL(), luminanceMap: lightCanvas.toDataURL(), ela: jpegCanvas.toDataURL(), name: file.name, synthetic, lightingMode };
}

export interface SerialTamperingReport {
  tampered: boolean;
  serialTamperingScore: number;
  elaRatio: number;
  noiseRatio: number;
  statusLabel: 'سليم إحصائياً' | 'اشتباه في كشط أو تلاعب موضعي بالسيريال';
  detail: string;
  checkedRegionCount: number;
}

export interface RoiAnomalyStats {
  elaMean: number;
  noiseVariance: number;
}

export function evaluateLocalizedTampering(
  roiStats: RoiAnomalyStats[],
  baselineElaMean: number,
  baselineNoiseVariance: number,
): SerialTamperingReport {
  if (!roiStats.length) {
    return {
      tampered: false,
      serialTamperingScore: 0,
      elaRatio: 1,
      noiseRatio: 1,
      statusLabel: 'سليم إحصائياً',
      detail: 'لم تتوفر مناطق كافية لفحص التلاعب الموضعي.',
      checkedRegionCount: 0,
    };
  }
  const safeBaseEla = Math.max(1.5, baselineElaMean);
  const safeBaseNoise = Math.max(12, baselineNoiseVariance);
  let maxElaRatio = 0;
  let maxNoiseRatio = 0;
  for (const r of roiStats) {
    maxElaRatio = Math.max(maxElaRatio, r.elaMean / safeBaseEla);
    maxNoiseRatio = Math.max(maxNoiseRatio, r.noiseVariance / safeBaseNoise);
  }
  const elaExcess = Math.min(1, Math.max(0, (maxElaRatio - 1.6) / 2.2));
  const noiseExcess = Math.min(1, Math.max(0, (maxNoiseRatio - 1.8) / 2.5));
  const serialTamperingScore = Math.round(Math.min(100, Math.max(0, (0.55 * elaExcess + 0.45 * noiseExcess) * 100)));
  // Do not flag sharp high-contrast printed serials when JPEG ELA is normal (< 1.85x).
  const tampered =
    maxElaRatio >= 1.85 &&
    ((maxElaRatio >= 2.2 && maxNoiseRatio >= 2.6) ||
      maxElaRatio >= 2.85 ||
      serialTamperingScore >= 65);
  return {
    tampered,
    serialTamperingScore,
    elaRatio: Number(maxElaRatio.toFixed(2)),
    noiseRatio: Number(maxNoiseRatio.toFixed(2)),
    statusLabel: tampered ? 'اشتباه في كشط أو تلاعب موضعي بالسيريال' : 'سليم إحصائياً',
    detail: tampered
      ? `رُصد تباين حاد في مستوى خطأ الضغط (ELA ${maxElaRatio.toFixed(2)}x) أو ضوضاء النسيج (${maxNoiseRatio.toFixed(2)}x) داخل منطقة السيريال/التوقيع مقارنة بالخلفية.`
      : `مستوى خطأ الضغط (ELA ${maxElaRatio.toFixed(2)}x) وضوضاء النسيج (${maxNoiseRatio.toFixed(2)}x) بمنطقة السيريال والتوقيع متسق مع الخلفية.`,
    checkedRegionCount: roiStats.length,
  };
}

function measurePatchAnomaly(
  canvas: HTMLCanvasElement,
  elaCanvas: HTMLCanvasElement | undefined,
  roi: { x: number; y: number; w: number; h: number },
): RoiAnomalyStats | null {
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx || canvas.width < 32 || canvas.height < 32) return null;
    const sx = Math.max(0, Math.floor(canvas.width * roi.x));
    const sy = Math.max(0, Math.floor(canvas.height * roi.y));
    const sw = Math.max(8, Math.min(canvas.width - sx, Math.floor(canvas.width * roi.w)));
    const sh = Math.max(8, Math.min(canvas.height - sy, Math.floor(canvas.height * roi.h)));
    const { data } = ctx.getImageData(sx, sy, sw, sh);

    const gray = new Float32Array(sw * sh);
    for (let i = 0; i < sw * sh; i++) {
      const p = i * 4;
      gray[i] = 0.299 * (data[p] ?? 0) + 0.587 * (data[p + 1] ?? 0) + 0.114 * (data[p + 2] ?? 0);
    }

    let lapSum = 0;
    let lapSq = 0;
    let lapN = 0;
    for (let y = 1; y < sh - 1; y++) {
      for (let x = 1; x < sw - 1; x++) {
        const idx = y * sw + x;
        const l =
          (gray[idx - 1] ?? 0) +
          (gray[idx + 1] ?? 0) +
          (gray[idx - sw] ?? 0) +
          (gray[idx + sw] ?? 0) -
          4 * (gray[idx] ?? 0);
        lapSum += l;
        lapSq += l * l;
        lapN++;
      }
    }
    const lapMean = lapN ? lapSum / lapN : 0;
    const noiseVariance = lapN ? Math.max(0, lapSq / lapN - lapMean * lapMean) : 0;

    let elaMean = 0;
    if (elaCanvas && elaCanvas.width === canvas.width && elaCanvas.height === canvas.height) {
      const ectx = elaCanvas.getContext('2d');
      if (ectx) {
        const edata = ectx.getImageData(sx, sy, sw, sh).data;
        let esum = 0;
        for (let i = 0; i < edata.length; i += 4) {
          esum += ((edata[i] ?? 0) + (edata[i + 1] ?? 0) + (edata[i + 2] ?? 0)) / 3;
        }
        elaMean = edata.length ? esum / (edata.length / 4) : 0;
      }
    } else {
      elaMean = Math.sqrt(noiseVariance) * 0.45;
    }

    return { elaMean, noiseVariance };
  } catch {
    return null;
  }
}

export function analyzeLocalizedSerialTampering(
  canvas: HTMLCanvasElement,
  elaCanvas: HTMLCanvasElement | undefined,
  serialRois: { x: number; y: number; w: number; h: number }[],
): SerialTamperingReport {
  const signatureRoi = { x: 0.34, y: 0.62, w: 0.32, h: 0.22 };
  const targetRois = [...serialRois, signatureRoi];
  const neutralPatches = [
    { x: 0.42, y: 0.35, w: 0.16, h: 0.18 },
    { x: 0.22, y: 0.42, w: 0.14, h: 0.16 },
    { x: 0.64, y: 0.42, w: 0.14, h: 0.16 },
  ];

  const baseStats = neutralPatches
    .map((p) => measurePatchAnomaly(canvas, elaCanvas, p))
    .filter((s): s is RoiAnomalyStats => s !== null);
  const roiStats = targetRois
    .map((r) => measurePatchAnomaly(canvas, elaCanvas, r))
    .filter((s): s is RoiAnomalyStats => s !== null);

  if (!baseStats.length || !roiStats.length) {
    return evaluateLocalizedTampering([], 1, 12);
  }

  const sortedEla = baseStats.map((s) => s.elaMean).sort((a, b) => a - b);
  const sortedNoise = baseStats.map((s) => s.noiseVariance).sort((a, b) => a - b);
  const mid = Math.floor(baseStats.length / 2);
  return evaluateLocalizedTampering(
    roiStats,
    sortedEla[mid] ?? 1.5,
    sortedNoise[mid] ?? 12,
  );
}

export type SpectralMode = 'uv_sim' | 'hsv_mask' | 'rb_channel';

export interface SpectralRenderResult {
  dataUrl: string;
  fluorescentPercent: number;
  fiberPercent: number;
}

export function renderSpectralChannel(
  source: HTMLCanvasElement,
  mode: SpectralMode,
): SpectralRenderResult {
  try {
    const sctx = source.getContext('2d');
    if (!sctx || !source.width || !source.height) {
      return { dataUrl: '', fluorescentPercent: 0, fiberPercent: 0 };
    }
    const w = source.width;
    const h = source.height;
    const { data } = sctx.getImageData(0, 0, w, h);
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const octx = out.getContext('2d');
    if (!octx) return { dataUrl: '', fluorescentPercent: 0, fiberPercent: 0 };
    const imgData = octx.createImageData(w, h);
    const dst = imgData.data;

    let fluoCount = 0;
    let fiberCount = 0;
    const total = w * h;

    for (let i = 0; i < data.length; i += 4) {
      const r8 = data[i] ?? 0;
      const g8 = data[i + 1] ?? 0;
      const b8 = data[i + 2] ?? 0;
      const r = r8 / 255;
      const g = g8 / 255;
      const b = b8 / 255;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const d = max - min;
      const s = max ? d / max : 0;
      const v = max;
      let hue = 0;
      if (d) {
        if (max === r) hue = ((g - b) / d) % 6;
        else if (max === g) hue = (b - r) / d + 2;
        else hue = (r - g) / d + 4;
        hue = ((hue / 6) % 1 + 1) % 1;
      }

      const isFluo = s > 0.48 && v > 0.55;
      const isRedFiber = (hue < 0.04 || hue > 0.94) && s > 0.45 && v > 0.35;
      const isBlueFiber = hue > 0.56 && hue < 0.72 && s > 0.4 && v > 0.28;
      if (isFluo) fluoCount++;
      if (isRedFiber || isBlueFiber) fiberCount++;

      if (mode === 'uv_sim') {
        if (isFluo) {
          if (hue < 0.18 || hue > 0.85) {
            dst[i] = 255;
            dst[i + 1] = 198;
            dst[i + 2] = 42;
          } else {
            dst[i] = 38;
            dst[i + 1] = 245;
            dst[i + 2] = 224;
          }
        } else if (isRedFiber) {
          dst[i] = 255;
          dst[i + 1] = 95;
          dst[i + 2] = 135;
        } else if (isBlueFiber) {
          dst[i] = 72;
          dst[i + 1] = 165;
          dst[i + 2] = 255;
        } else {
          dst[i] = Math.round(r8 * 0.08 + 6);
          dst[i + 1] = Math.round(g8 * 0.09 + 8);
          dst[i + 2] = Math.round(b8 * 0.2 + 18);
        }
        dst[i + 3] = 255;
      } else if (mode === 'hsv_mask') {
        if (isFluo) {
          dst[i] = 0;
          dst[i + 1] = 255;
          dst[i + 2] = 210;
        } else if (isRedFiber) {
          dst[i] = 255;
          dst[i + 1] = 65;
          dst[i + 2] = 110;
        } else if (isBlueFiber) {
          dst[i] = 60;
          dst[i + 1] = 155;
          dst[i + 2] = 255;
        } else {
          dst[i] = 7;
          dst[i + 1] = 11;
          dst[i + 2] = 18;
        }
        dst[i + 3] = 255;
      } else {
        // rb_channel: Blue/Red differential reveals latent ink and erased strokes
        dst[i] = r8;
        dst[i + 1] = Math.min(255, Math.round(Math.abs(r8 - b8) * 1.4));
        dst[i + 2] = b8;
        dst[i + 3] = 255;
      }
    }

    octx.putImageData(imgData, 0, 0);
    return {
      dataUrl: out.toDataURL(),
      fluorescentPercent: Number(((fluoCount / Math.max(1, total)) * 100).toFixed(2)),
      fiberPercent: Number(((fiberCount / Math.max(1, total)) * 100).toFixed(2)),
    };
  } catch {
    return { dataUrl: '', fluorescentPercent: 0, fiberPercent: 0 };
  }
}

export function rgbToLab(r8: number, g8: number, b8: number): [number, number, number] {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const r = lin(r8), g = lin(g8), b = lin(b8);
  const x = (r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047;
  const y = r * 0.2126729 + g * 0.7151522 + b * 0.072175;
  const z = (r * 0.0193339 + g * 0.119192 + b * 0.9503041) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function computeDeltaEFromRgb(
  rgbA: [number, number, number],
  rgbB: [number, number, number],
): number {
  const [l1, a1, b1] = rgbToLab(rgbA[0], rgbA[1], rgbA[2]);
  const [l2, a2, b2] = rgbToLab(rgbB[0], rgbB[1], rgbB[2]);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

export function computeMeanDeltaE(
  canvasA: HTMLCanvasElement,
  canvasB: HTMLCanvasElement,
): number {
  try {
    const gw = 32, gh = 16;
    const sample = (c: HTMLCanvasElement) => {
      const tmp = document.createElement('canvas');
      tmp.width = gw;
      tmp.height = gh;
      const ctx = tmp.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(c, 0, 0, gw, gh);
      return ctx.getImageData(0, 0, gw, gh).data;
    };
    const dA = sample(canvasA);
    const dB = sample(canvasB);
    if (!dA || !dB) return 0;
    let total = 0;
    const n = gw * gh;
    for (let i = 0; i < dA.length; i += 4) {
      total += computeDeltaEFromRgb(
        [dA[i] ?? 0, dA[i + 1] ?? 0, dA[i + 2] ?? 0],
        [dB[i] ?? 0, dB[i + 1] ?? 0, dB[i + 2] ?? 0],
      );
    }
    return Number((total / n).toFixed(2));
  } catch {
    return 0;
  }
}

export interface PairSpecimenInfo {
  hash: string;
  banknoteId: string;
  prefix: string;
  serialNumber: string;
  aspectRatio: number;
  sharpness: number;
  deltaE?: number;
}

export interface PairComparisonResult {
  duplicateSerial: boolean;
  sameFileHash: boolean;
  serialAlertTitle: string;
  serialAlertDetail: string;
  deltaE: number;
  aspectDiffPercent: number;
  sharpnessDiff: number;
}

export function compareBanknotePair(
  a: PairSpecimenInfo,
  b: PairSpecimenInfo,
): PairComparisonResult {
  const prefA = a.prefix.trim();
  const prefB = b.prefix.trim();
  const numA = a.serialNumber.replace(/\s+/g, '');
  const numB = b.serialNumber.replace(/\s+/g, '');
  const hasFullA = prefA.length > 0 && numA.length >= 4;
  const hasFullB = prefB.length > 0 && numB.length >= 4;
  const serialMatch = hasFullA && hasFullB && prefA === prefB && numA === numB && a.banknoteId === b.banknoteId;
  const sameFileHash = a.hash === b.hash && a.hash.length > 0;
  const duplicateSerial = serialMatch && !sameFileHash;

  const deltaE = Number((b.deltaE ?? 0).toFixed(2));
  const aspectDiffPercent = Number(
    ((Math.abs(a.aspectRatio - b.aspectRatio) / Math.max(0.01, a.aspectRatio)) * 100).toFixed(2),
  );
  const sharpnessDiff = Number(Math.abs(a.sharpness - b.sharpness).toFixed(1));

  let serialAlertTitle = 'بانتظار قراءة السيريال للعينتين';
  let serialAlertDetail = 'ارفع الورقة الثانية أو أدخل السيريال للتحقق من عدم تكرار الرقم المسلسل.';
  if (sameFileHash && serialMatch) {
    serialAlertTitle = 'نفس ملف الصورة (عينة مطابقة رقمياً)';
    serialAlertDetail = 'تم تحميل نفس الملف في الخانتين؛ ارفع صورة ورقة نقدية ثانية لإجراء مقارنة حقيقية.';
  } else if (duplicateSerial) {
    serialAlertTitle = 'تزوير مؤكد — تطابق الرقم المسلسل في عينتين مختلفتين (مطبوعات متكررة)';
    serialAlertDetail = `رُصد تطابق كامل للبريفكس والرقم المسلسل (${prefA} ${numA}) لنفس الفئة عبر عينتين مختلفتي البصمة الرقمية.`;
  } else if (hasFullA && hasFullB) {
    serialAlertTitle = 'السيريال مختلف — لا يوجد تكرار';
    serialAlertDetail = `العينة أ (${prefA} ${numA}) تختلف عن العينة ب (${prefB} ${numB}).`;
  }

  return {
    duplicateSerial,
    sameFileHash,
    serialAlertTitle,
    serialAlertDetail,
    deltaE,
    aspectDiffPercent,
    sharpnessDiff,
  };
}
export type DemoKind = 'polymer' | '100' | 'flat' | 'moire' | 'blur';
export async function makeDemo(kind: DemoKind): Promise<File> {
  const c = document.createElement('canvas'); c.width = 990; c.height = kind === 'polymer' ? 518 : 420; const g = c.getContext('2d')!;
  const polymer = kind === 'polymer'; g.fillStyle = polymer ? '#e4c4a5' : '#d6cce2'; g.fillRect(0,0,c.width,c.height);
  g.strokeStyle = polymer ? '#967856' : '#817195'; g.lineWidth = 1;
  for(let i=0;i<90;i++){ g.beginPath(); for(let x=0;x<990;x+=3){ const y=35+i*4+Math.sin(x/24+i*.8)*7; if(x===0)g.moveTo(x,y); else g.lineTo(x,y); }g.stroke(); }
  g.strokeRect(18,18,954,c.height-36);g.strokeRect(25,25,940,c.height-50);
  for(let r=14;r<120;r+=3){g.beginPath();g.ellipse(195,c.height/2,r,r*.9,0,0,Math.PI*2);g.stroke();}
  g.fillStyle = polymer ? '#694931' : '#514265'; g.textAlign='center'; g.font='bold 33px serif';g.fillText('البنك المركزي المصري',640,75);
  // Architectural engraving is a deliberately synthetic schematic, never a reproduction.
  for(let j=0;j<8;j++){ const x=440+j*48; g.strokeRect(x,215,38,118); g.beginPath();g.arc(x+19,215,19,Math.PI,0);g.stroke(); }
  g.strokeRect(448,174,366,160);g.beginPath();g.ellipse(630,173,76,48,0,Math.PI,0);g.stroke();
  for(const x of [415,825]){g.strokeRect(x,115,16,218);g.beginPath();g.moveTo(x-8,115);g.lineTo(x+8,80);g.lineTo(x+24,115);g.closePath();g.stroke();}
  g.font='bold 65px serif';g.textAlign='left';g.fillText(polymer?'10':'100',45,c.height-37);g.textAlign='right';g.fillText(polymer?'١٠':'١٠٠',940,c.height-37);
  g.font='20px serif';g.textAlign='center';g.fillText(polymer?'عشرة جنيهات':'مائة جنيه',625,c.height-40);
  g.save();g.translate(495,c.height/2);g.rotate(-.12);g.fillStyle='#392e4b';g.globalAlpha=.65;g.font='bold 36px sans-serif';g.fillText('SYNTHETIC • نموذج تعليمي',0,0);g.restore();
  if(polymer){g.clearRect(105,100,100,250);g.strokeRect(105,100,100,250);}
  if(kind==='flat'){g.fillStyle='rgba(160,150,170,.65)';g.fillRect(0,0,c.width,c.height);}
  if(kind==='moire'){g.strokeStyle='rgba(0,0,0,.65)';g.lineWidth=2;for(let x=0;x<c.width;x+=7){g.beginPath();g.moveTo(x,0);g.lineTo(x,c.height);g.stroke();}}
  if(kind==='blur'){const copy=document.createElement('canvas');copy.width=c.width;copy.height=c.height;copy.getContext('2d')!.drawImage(c,0,0);g.filter='blur(9px)';g.drawImage(copy,0,0);}
  const blob = await new Promise<Blob>((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(new Error('تعذر إنشاء النموذج')),'image/png'));return new File([blob],`synthetic-${kind}.png`,{type:'image/png'});
}
