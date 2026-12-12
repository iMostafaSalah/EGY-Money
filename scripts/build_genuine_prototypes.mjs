import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_DATASET_DIR =
  'D:\\UNI\\BNU 2 - UNI 4\\EGP_Forensic_CV\\egp_banknote_workspace\\data\\raw\\primary_egp_capture\\genuine';
const OUTPUT_PATH = path.resolve(process.cwd(), 'src/data/genuinePrototypes.json');

const datasetDir = process.argv[2] || DEFAULT_DATASET_DIR;
const samplesPerClass = Number(process.argv[3] || 25);

const pyScript = `
import os, sys, json, math
import cv2
import numpy as np

dataset_dir = sys.argv[1]
max_per_class = int(sys.argv[2])
output_path = sys.argv[3]

CLASS_SOURCES = {
    '5-paper': [
        os.path.join(dataset_dir, '005_egp_paper'),
        os.path.join(dataset_dir, 'dataset', 'train', '5'),
        os.path.join(dataset_dir, 'preprocessed', 'Train', '5'),
    ],
    '10-paper': [
        os.path.join(dataset_dir, '010_egp_paper'),
        os.path.join(dataset_dir, 'dataset', 'train', '10'),
        os.path.join(dataset_dir, 'preprocessed', 'Train', '10'),
    ],
    '10-polymer': [
        os.path.join(dataset_dir, '010_egp_polymer'),
        os.path.join(dataset_dir, 'dataset', 'train', '10 (new)'),
        os.path.join(dataset_dir, 'preprocessed', 'Train', '10 new'),
    ],
    '20-paper': [
        os.path.join(dataset_dir, '020_egp_paper'),
        os.path.join(dataset_dir, 'dataset', 'train', '20'),
        os.path.join(dataset_dir, 'preprocessed', 'Train', '20'),
    ],
    '20-polymer': [
        os.path.join(dataset_dir, '020_egp_polymer'),
        os.path.join(dataset_dir, 'dataset', 'train', '20 (new)'),
        os.path.join(dataset_dir, 'preprocessed', 'Train', '20 new'),
    ],
    '50-paper': [
        os.path.join(dataset_dir, '050_egp_paper'),
        os.path.join(dataset_dir, 'dataset', 'train', '50'),
        os.path.join(dataset_dir, 'preprocessed', 'Train', '50'),
    ],
    '100-paper': [
        os.path.join(dataset_dir, '100_egp_paper'),
        os.path.join(dataset_dir, 'dataset', 'train', '100'),
        os.path.join(dataset_dir, 'preprocessed', 'Train', '100'),
    ],
    '200-paper': [
        os.path.join(dataset_dir, '200_egp_paper'),
        os.path.join(dataset_dir, 'dataset', 'train', '200'),
        os.path.join(dataset_dir, 'preprocessed', 'Train', '200'),
    ],
}

def srgb_to_lab_channels(rgb):
    # rgb: float32 (H, W, 3) in [0, 1]
    lin = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
    r, g, b = lin[:, :, 0], lin[:, :, 1], lin[:, :, 2]
    x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047
    y = (r * 0.2126 + g * 0.7152 + b * 0.0722) / 1.00000
    z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883
    def f(t):
        return np.where(t > 0.008856, np.cbrt(t), 7.787 * t + 16.0 / 116.0)
    fx, fy, fz = f(x), f(y), f(z)
    L = (116.0 * fy - 16.0) / 100.0
    a = ((500.0 * (fx - fy)) + 128.0) / 255.0
    b_ch = ((200.0 * (fy - fz)) + 128.0) / 255.0
    return L, a, b_ch

def extract_descriptor(img_bgr):
    resized = cv2.resize(img_bgr, (64, 32), interpolation=cv2.INTER_AREA)
    rgb = cv2.cvtColor(resized, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
    L, a, b_ch = srgb_to_lab_channels(rgb)
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]

    hx = np.zeros((32, 64), dtype=np.float32)
    vy = np.zeros((32, 64), dtype=np.float32)
    hx[:, 1:-1] = np.abs(lum[:, 2:] - lum[:, :-2])
    vy[1:-1, :] = np.abs(lum[2:, :] - lum[:-2, :])

    feats = []
    for row in range(2):
        y0, y1 = row * 16, (row + 1) * 16
        for col in range(4):
            x0, x1 = col * 16, (col + 1) * 16
            cL = L[y0:y1, x0:x1]
            ca = a[y0:y1, x0:x1]
            cb = b_ch[y0:y1, x0:x1]
            chx = hx[y0:y1, x0:x1]
            cvy = vy[y0:y1, x0:x1]
            feats.extend([
                float(np.mean(cL)),
                float(np.mean(ca)),
                float(np.mean(cb)),
                float(np.std(cL)),
                float(np.std(ca)),
                float(np.std(cb)),
                float(np.mean(chx)),
                float(np.mean(cvy)),
            ])
    vec = np.array(feats, dtype=np.float32)
    norm = float(np.linalg.norm(vec))
    if norm > 1e-6:
        vec = vec / norm
    return [round(float(v), 3) for v in vec]

def list_images(folder):
    if not os.path.isdir(folder):
        return []
    exts = {'.jpg', '.jpeg', '.png', '.webp'}
    return [
        os.path.join(folder, f)
        for f in sorted(os.listdir(folder))
        if os.path.splitext(f)[1].lower() in exts
    ]

prototypes = []
centroids = {}

for cls_id, folders in CLASS_SOURCES.items():
    files = []
    # Always include official reference shots first
    ref_files = list_images(folders[0]) if len(folders) > 0 else []
    files.extend(ref_files)

    pool = []
    for fdir in folders[1:]:
        pool.extend(list_images(fdir))

    needed = max(0, max_per_class - len(files))
    if pool and needed > 0:
        step = max(1, len(pool) // needed)
        sampled = pool[::step][:needed]
        files.extend(sampled)

    cls_vecs = []
    for fpath in files:
        # Handle Unicode paths on Windows with np.fromfile + cv2.imdecode
        try:
            raw = np.fromfile(fpath, dtype=np.uint8)
            img = cv2.imdecode(raw, cv2.IMREAD_COLOR)
            if img is None:
                continue
            vec = extract_descriptor(img)
            cls_vecs.append(vec)
            prototypes.append({'id': cls_id, 'v': vec})
        except Exception:
            continue

    if cls_vecs:
        mean_vec = np.mean(np.array(cls_vecs, dtype=np.float32), axis=0)
        norm = float(np.linalg.norm(mean_vec))
        if norm > 1e-6:
            mean_vec = mean_vec / norm
        centroids[cls_id] = [round(float(v), 3) for v in mean_vec]

payload = {
    'version': 1,
    'dims': 64,
    'descriptor': '4x2_spatial_cielab_edges_l2',
    'centroids': centroids,
    'prototypes': prototypes,
}

os.makedirs(os.path.dirname(output_path), exist_ok=True)
with open(output_path, 'w', encoding='utf-8') as f:
    json.dump(payload, f, separators=(',', ':'))

print(json.dumps({
    'output': output_path,
    'prototypeCount': len(prototypes),
    'classCount': len(centroids),
    'bytes': os.path.getsize(output_path),
}))
`;

if (!fs.existsSync(datasetDir)) {
  console.error(`Dataset directory not found: ${datasetDir}`);
  process.exit(1);
}

const out = execFileSync('python', ['-c', pyScript, datasetDir, String(samplesPerClass), OUTPUT_PATH], {
  encoding: 'utf8',
});
console.log(out.trim());
