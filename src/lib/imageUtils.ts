import type { CropPreset, CropRect, FrameTransform, PlaybackMode, StopMotionFrame } from '../types/stopmotion';

export function makeId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `f-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load frame image'));
    img.src = src;
  });
}

export function getRotatedSize(w: number, h: number, rotation: 0 | 90 | 180 | 270): { width: number; height: number } {
  if (rotation === 90 || rotation === 270) {
    return { width: h, height: w };
  }
  return { width: w, height: h };
}

export function getOutputDimensions(
  srcWidth: number,
  srcHeight: number,
  transform: FrameTransform,
  maxLongEdge: number
): { width: number; height: number } {
  const rot = getRotatedSize(srcWidth, srcHeight, transform.rotation);
  const cropW = Math.max(1, rot.width * transform.crop.w);
  const cropH = Math.max(1, rot.height * transform.crop.h);
  const scale = Math.min(1, maxLongEdge / Math.max(cropW, cropH));
  // Ensure even dimensions for H.264 MP4 compatibility
  const w = Math.max(2, Math.round((cropW * scale) / 2) * 2);
  const h = Math.max(2, Math.round((cropH * scale) / 2) * 2);
  return { width: w, height: h };
}

export function renderTransformedFrameToCanvas(
  img: HTMLImageElement,
  transform: FrameTransform,
  targetCanvas: HTMLCanvasElement,
  outWidth: number,
  outHeight: number
): void {
  targetCanvas.width = outWidth;
  targetCanvas.height = outHeight;
  const ctx = targetCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  const rotSize = getRotatedSize(img.naturalWidth || img.width, img.naturalHeight || img.height, transform.rotation);

  // First draw rotated & flipped full image onto an offscreen canvas if needed
  let source: CanvasImageSource = img;
  let sourceW = img.naturalWidth || img.width;
  let sourceH = img.naturalHeight || img.height;

  if (transform.rotation !== 0 || transform.flipX) {
    const temp = document.createElement('canvas');
    temp.width = rotSize.width;
    temp.height = rotSize.height;
    const tctx = temp.getContext('2d');
    if (tctx) {
      tctx.translate(rotSize.width / 2, rotSize.height / 2);
      if (transform.flipX) tctx.scale(-1, 1);
      tctx.rotate((transform.rotation * Math.PI) / 180);
      tctx.drawImage(img, -sourceW / 2, -sourceH / 2, sourceW, sourceH);
      source = temp;
      sourceW = rotSize.width;
      sourceH = rotSize.height;
    }
  }

  const sx = Math.max(0, transform.crop.x * sourceW);
  const sy = Math.max(0, transform.crop.y * sourceH);
  const sw = Math.max(1, Math.min(sourceW - sx, transform.crop.w * sourceW));
  const sh = Math.max(1, Math.min(sourceH - sy, transform.crop.h * sourceH));

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, outWidth, outHeight);
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, outWidth, outHeight);
}

export function getPresetAspect(preset: CropPreset): number | null {
  switch (preset) {
    case '1:1':
      return 1;
    case '4:3':
      return 4 / 3;
    case '3:4':
      return 3 / 4;
    case '16:9':
      return 16 / 9;
    case '9:16':
      return 9 / 16;
    default:
      return null;
  }
}

export function fitCropToPreset(
  preset: CropPreset,
  containerAspect: number,
  current?: CropRect
): CropRect {
  const targetAspect = getPresetAspect(preset);
  if (!targetAspect) {
    return current ?? { x: 0, y: 0, w: 1, h: 1 };
  }
  // Normalized rect (w * containerAspect) / h = targetAspect => w / h = targetAspect / containerAspect
  const normRatio = targetAspect / containerAspect;
  let w = 1;
  let h = 1;
  if (normRatio >= 1) {
    w = 1;
    h = 1 / normRatio;
  } else {
    h = 1;
    w = normRatio;
  }
  const x = (1 - w) / 2;
  const y = (1 - h) / 2;
  return { x, y, w, h };
}

export function clampCrop(crop: CropRect): CropRect {
  const minSize = 0.1;
  const w = Math.max(minSize, Math.min(1, crop.w));
  const h = Math.max(minSize, Math.min(1, crop.h));
  const x = Math.max(0, Math.min(1 - w, crop.x));
  const y = Math.max(0, Math.min(1 - h, crop.y));
  return { x, y, w, h };
}

export function expandPlaybackFrames(frames: StopMotionFrame[], mode: PlaybackMode): StopMotionFrame[] {
  if (mode !== 'pingpong' || frames.length <= 2) return frames;
  const reverseMiddle = frames.slice(1, -1).reverse();
  return [...frames, ...reverseMiddle];
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)}s`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function captureVideoFrame(
  video: HTMLVideoElement,
  maxLongEdge = 1080,
  quality = 0.86
): { dataUrl: string; width: number; height: number } | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;

  const scale = Math.min(1, maxLongEdge / Math.max(vw, vh));
  const width = Math.max(2, Math.round((vw * scale) / 2) * 2);
  const height = Math.max(2, Math.round((vh * scale) / 2) * 2);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, width, height);

  return {
    dataUrl: canvas.toDataURL('image/jpeg', quality),
    width,
    height,
  };
}

export async function importImageFile(file: File, maxLongEdge = 1080): Promise<StopMotionFrame | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const img = await loadImage(String(reader.result));
        const vw = img.naturalWidth;
        const vh = img.naturalHeight;
        const scale = Math.min(1, maxLongEdge / Math.max(vw, vh));
        const width = Math.max(2, Math.round((vw * scale) / 2) * 2);
        const height = Math.max(2, Math.round((vh * scale) / 2) * 2);

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, width, height);

        resolve({
          id: makeId(),
          dataUrl: canvas.toDataURL('image/jpeg', 0.86),
          width,
          height,
          durationMs: 125,
          createdAt: Date.now(),
        });
      } catch {
        resolve(null);
      }
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

/** Generates a crisp 10-frame squash-and-stretch stop-motion sample clip for camera-less testing. */
export function generateSampleFrames(durationMs = 110): StopMotionFrame[] {
  const width = 640;
  const height = 480;
  const total = 10;
  const frames: StopMotionFrame[] = [];
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return frames;

  for (let i = 0; i < total; i++) {
    const t = i / (total - 1);
    const bounce = Math.abs(Math.sin(t * Math.PI * 1.0)); // 0 -> 1 -> 0
    const y = 370 - bounce * 235;
    const x = 110 + t * 420;
    const isSquash = bounce < 0.14;
    const sx = isSquash ? 1.32 : 1 - (1 - bounce) * 0.08;
    const sy = isSquash ? 0.72 : 1 + (1 - bounce) * 0.12;

    // Warm tabletop studio backdrop
    const bg = ctx.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, '#2a2d34');
    bg.addColorStop(0.72, '#1f2228');
    bg.addColorStop(0.73, '#38322c');
    bg.addColorStop(1, '#29241f');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    // Subtle tabletop paper horizon & tape marks
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, 350);
    ctx.lineTo(width, 350);
    ctx.stroke();

    // Small background blocks for parallax/motion feel
    ctx.fillStyle = '#474c57';
    ctx.fillRect(72, 270, 54, 80);
    ctx.fillStyle = '#3d434e';
    ctx.fillRect(514, 240, 62, 110);

    // Soft cast shadow on table
    const shadowScale = 1 - bounce * 0.45;
    ctx.fillStyle = `rgba(0, 0, 0, ${0.38 - bounce * 0.18})`;
    ctx.beginPath();
    ctx.ellipse(x, 405, 48 * shadowScale, 12 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Hand-sculpted vermilion clay sphere
    ctx.save();
    ctx.translate(x, y + (isSquash ? 10 : 0));
    ctx.scale(sx, sy);

    const ballGrad = ctx.createRadialGradient(-14, -18, 6, 0, 0, 48);
    ballGrad.addColorStop(0, '#ff7d6b');
    ballGrad.addColorStop(0.55, '#f04438');
    ballGrad.addColorStop(1, '#9e1c14');
    ctx.fillStyle = ballGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 44, 0, Math.PI * 2);
    ctx.fill();

    // Subtle clay eyes facing direction of travel
    ctx.fillStyle = '#18181b';
    ctx.beginPath();
    ctx.arc(12, -8, 5, 0, Math.PI * 2);
    ctx.arc(26, -8, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.arc(13.5, -9.5, 1.8, 0, Math.PI * 2);
    ctx.arc(27.5, -9.5, 1.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    frames.push({
      id: makeId(),
      dataUrl: canvas.toDataURL('image/jpeg', 0.86),
      width,
      height,
      durationMs,
      createdAt: Date.now() + i,
    });
  }

  return frames;
}
