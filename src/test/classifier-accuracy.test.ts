import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { banknotes } from '@/data/cbeDatabase';
import { referenceManifest } from '@/data/referenceManifest';
import { computeVisualSignature } from '@/services/canvasForensics';
import { computeReferenceScores, parseModelLabels } from '@/services/tfjsClassifier';

function makeFakeCanvas(w: number, h: number, rgbBytes: number[]): HTMLCanvasElement {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = rgbBytes[i * 3] ?? 0;
    data[i * 4 + 1] = rgbBytes[i * 3 + 1] ?? 0;
    data[i * 4 + 2] = rgbBytes[i * 3 + 2] ?? 0;
    data[i * 4 + 3] = 255;
  }
  return {
    width: w,
    height: h,
    getContext: () => ({
      getImageData: () => ({ data }),
    }),
  } as unknown as HTMLCanvasElement;
}

describe('8-folder reference accuracy with TF.js + Reference Fusion', () => {
  it('classifies all 8 public/reference_notes folders to their exact denomination and substrate', async () => {
    const pyScript = `
import json, os
from PIL import Image
manifest = json.loads(os.environ['MANIFEST_JSON'])
out = []
for item in manifest:
    p = os.path.join('public', 'reference_notes', item['folder'], item['filename'])
    img = Image.open(p).convert('RGB').resize((64, 32))
    img_224 = Image.open(p).convert('RGB').resize((224, 224))
    out.append({
        'id': item['id'],
        'side': item['side'],
        'rgb64': list(img.tobytes()),
        'rgb224': list(img_224.tobytes())
    })
print(json.dumps(out))
`;
    const raw = execFileSync('python', ['-c', pyScript], {
      env: { ...process.env, MANIFEST_JSON: JSON.stringify(referenceManifest) },
      maxBuffer: 50 * 1024 * 1024,
      encoding: 'utf8',
    });
    const decoded = JSON.parse(raw) as { id: string; side: string; rgb64: number[]; rgb224: number[] }[];

    const templates = decoded.map((d) => ({
      id: d.id,
      signature: computeVisualSignature(makeFakeCanvas(64, 32, d.rgb64)),
    }));

    const tf = await import('@tensorflow/tfjs');
    const dir = path.resolve(process.cwd(), 'public/models/egp_currency_tfjs');
    const modelJson = JSON.parse(fs.readFileSync(path.join(dir, 'model.json'), 'utf8'));
    const labels = parseModelLabels(JSON.parse(fs.readFileSync(path.join(dir, 'labels.json'), 'utf8')));
    const handler = {
      load: async () => {
        const specs = modelJson.weightsManifest.flatMap((g: { weights: unknown[] }) => g.weights);
        const bufs = modelJson.weightsManifest.flatMap((g: { paths: string[] }) =>
          g.paths.map((p: string) => fs.readFileSync(path.join(dir, p))),
        );
        return {
          modelTopology: modelJson.modelTopology,
          format: modelJson.format,
          generatedBy: modelJson.generatedBy,
          convertedBy: modelJson.convertedBy,
          weightSpecs: specs,
          weightData: Buffer.concat(bufs).buffer,
        };
      },
    };
    const graphModel = await tf.loadGraphModel(handler);

    // Test front-side sample from each of the 8 folders
    const frontSamples = banknotes.map((b) => decoded.find((d) => d.id === b.id)!);
    expect(frontSamples).toHaveLength(8);

    for (const sample of frontSamples) {
      const querySig = computeVisualSignature(makeFakeCanvas(64, 32, sample.rgb64));
      const refScores = computeReferenceScores(querySig, templates)!;
      expect(refScores).not.toBeNull();

      const tfScores = tf.tidy(() => {
        const t = tf.tensor4d(Float32Array.from(sample.rgb224), [1, 224, 224, 3], 'float32');
        const out = graphModel.predict(t) as import('@tensorflow/tfjs').Tensor;
        return Array.from(out.dataSync());
      });
      const tfTotal = tfScores.reduce((a, b) => a + b, 0);
      const tfMap: Record<string, number> = {};
      labels.forEach((id, i) => {
        tfMap[id] = (tfScores[i] ?? 0) / tfTotal;
      });

      const fused = banknotes
        .map((note) => {
          const tenRefSum = (refScores['10-paper'] ?? 0) + (refScores['10-polymer'] ?? 0) || 1;
          const twentyRefSum = (refScores['20-paper'] ?? 0) + (refScores['20-polymer'] ?? 0) || 1;
          const tfBase =
            note.id === '10-paper' || note.id === '10-polymer'
              ? (tfMap['10-polymer'] ?? 0) * ((refScores[note.id] ?? 0) / tenRefSum)
              : note.id === '20-paper' || note.id === '20-polymer'
                ? (tfMap['20-polymer'] ?? 0) * ((refScores[note.id] ?? 0) / twentyRefSum)
                : (tfMap[note.id] ?? 0);
          return { id: note.id, score: 0.72 * (refScores[note.id] ?? 0) + 0.28 * tfBase };
        })
        .sort((a, b) => b.score - a.score);

      expect(fused[0]?.id).toBe(sample.id);
    }
    // This test boots Python/PIL and TensorFlow.js from scratch. On slower or
    // memory-constrained CI workers it can take 60–120s, so keep a generous
    // timeout that still fails on a real hang.
  }, 180000);
});
