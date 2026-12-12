# Welcome to your Lovable project

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Open your project in the [Lovable editor](https://lovable.dev) and keep building.

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: connect the project to GitHub and every change made in Lovable is committed straight to your repository.
- **Full ownership**: this code is yours. Push to your repository and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

## Built with

- TanStack Start
- TypeScript
- React
- Tailwind CSS

## Optional TensorFlow.js model

The application works without any model files through clearly labeled Canvas heuristics.
Place a TensorFlow.js **LayersModel** export at `public/models/egp_currency_tfjs/model.json`, along with all weight shards named in its weightsManifest and `labels.json`. Restart/reload the app after adding files; the optional loader caches the first attempt per browser session.

`labels.json` is an array in the exact output-class order (or a numeric-index object):

```json
["5-paper", "10-paper", "10-polymer", "20-paper", "20-polymer", "50-paper", "100-paper", "200-paper"]
```

Input is RGB, resized to the model's input dimensions (224×224 if unspecified), normalized to [0,1], with batch dimension 1. Output must be a single nonnegative probability/score vector matching the labels. Other preprocessing, graph models, logits, or authenticity outputs require an adapter update. Model and label failures always fall back to local heuristics.

## Forensic scope

This is not an authenticity classifier or a validated forensic instrument. HSV, aspect ratio, window-like cues, grayscale moments, FFT periodicity, edges and JPEG recompression differences are exploratory. Pixel moments are **not** the wavelet-derived UCI dataset features. An RGB photo does not establish tactile, UV, IR, or magnetic properties. Synthetic samples are generated illustrations and always abstain. Supporting shots are preserved for human review, not automatically fused. Tilt input captures a still image, not video/OVI tracking. No image leaves the browser; evidence is not persisted between page reloads.

Printable reports use the browser's Print → Save as PDF dialog. Text reports download directly. Run `bun run test --maxWorkers=2` for decision, math, label-contract and routing checks.
