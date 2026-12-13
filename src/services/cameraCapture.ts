/**
 * Wide banknote camera helpers.
 *
 * An Egyptian banknote is roughly 2.1:1, so the capture UI frames a 2.1:1
 * window and the saved evidence is cropped to exactly the same pixels the user
 * saw. Keeping this math in a pure module makes it testable and keeps all
 * browser media APIs inside handlers/effects for SSR safety.
 */
export const BANKNOTE_CAPTURE_ASPECT = 2.1;
/** The evidence pipeline downscales to 768 px anyway; 1536 keeps detail without huge PNGs. */
export const CAMERA_MAX_CAPTURE_WIDTH = 1536;

export const CAMERA_VIDEO_CONSTRAINTS: MediaStreamConstraints = {
  audio: false,
  video: {
    facingMode: { ideal: 'environment' },
    width: { ideal: 1920 },
    height: { ideal: 1080 },
  },
};

export interface CaptureCrop {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * Region of the video that CSS `object-fit: cover` shows inside a frame of
 * `targetAspect`. The crop is centered, matching the browser's default
 * object-position (50% 50%).
 */
export function computeWideCaptureCrop(
  videoWidth: number,
  videoHeight: number,
  targetAspect: number = BANKNOTE_CAPTURE_ASPECT,
): CaptureCrop | null {
  if (!Number.isFinite(videoWidth) || !Number.isFinite(videoHeight)) return null;
  if (!Number.isFinite(targetAspect) || targetAspect <= 0) return null;
  const w = Math.floor(videoWidth);
  const h = Math.floor(videoHeight);
  if (w < 2 || h < 2) return null;

  if (w / h > targetAspect) {
    // Video is wider than the frame: crop equal amounts from left and right.
    const sw = Math.max(1, Math.min(w, Math.round(h * targetAspect)));
    return { sx: Math.max(0, Math.round((w - sw) / 2)), sy: 0, sw, sh: h };
  }
  // Video is taller than the frame: crop equal amounts from top and bottom.
  const sh = Math.max(1, Math.min(h, Math.round(w / targetAspect)));
  return { sx: 0, sy: Math.max(0, Math.round((h - sh) / 2)), sw: w, sh };
}

/** Draw the visible wide area of the live video into a canvas. */
export function captureVideoFrameToCanvas(
  video: HTMLVideoElement,
  options?: { targetAspect?: number; maxWidth?: number },
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const targetAspect = options?.targetAspect ?? BANKNOTE_CAPTURE_ASPECT;
  const maxWidth = Math.max(1, options?.maxWidth ?? CAMERA_MAX_CAPTURE_WIDTH);
  const crop = computeWideCaptureCrop(video.videoWidth, video.videoHeight, targetAspect);
  if (!crop) return null;

  const scale = Math.min(1, maxWidth / crop.sw);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(crop.sw * scale));
  canvas.height = Math.max(1, Math.round(crop.sh * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(
    video,
    crop.sx,
    crop.sy,
    crop.sw,
    crop.sh,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  return canvas;
}

/** Capture the visible wide area and wrap it as a PNG file for the evidence pipeline. */
export async function captureVideoFrameFile(
  video: HTMLVideoElement,
  filename = `camera-${Date.now()}.png`,
): Promise<File | null> {
  const canvas = captureVideoFrameToCanvas(video);
  if (!canvas) return null;
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/png');
  });
  if (!blob) return null;
  return new File([blob], filename, { type: 'image/png' });
}
