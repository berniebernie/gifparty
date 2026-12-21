import { GIFEncoder, quantize, applyPalette } from 'gifenc';
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import type {
  ExportResolution,
  FrameTransform,
  PartyItem,
  PlaybackMode,
  StopMotionFrame,
} from '../types/stopmotion';
import {
  expandPlaybackFrames,
  getOutputDimensions,
  loadImage,
  renderTransformedFrameToCanvas,
} from './imageUtils';

export interface ExportProgress {
  phase: string;
  progress: number; // 0..1
}

export interface ExportLabels {
  prepGif?: string;
  encodeGif?: (current: number, total: number) => string;
  finalizeGif?: string;
  prepMp4?: string;
  encodeMp4?: (current: number, total: number) => string;
  encodeMp4Server?: string;
  mp4Ready?: string;
}

function yieldFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality = 0.82): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Could not encode JPEG frame'));
      },
      'image/jpeg',
      quality
    );
  });
}

async function readJsonSafe(res: Response): Promise<Record<string, unknown> | null> {
  const ct = res.headers.get('content-type') ?? '';
  if (!ct.toLowerCase().includes('application/json')) return null;
  try {
    const text = await res.text();
    if (!text.trim()) return null;
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function encodeGif(
  frames: StopMotionFrame[],
  transform: FrameTransform,
  maxLongEdge: ExportResolution,
  playbackMode: PlaybackMode,
  onProgress?: (p: ExportProgress) => void,
  labels?: ExportLabels
): Promise<{ blob: Blob; width: number; height: number; durationMs: number; frameCount: number }> {
  const sequence = expandPlaybackFrames(frames, playbackMode);
  if (sequence.length === 0) throw new Error('Add at least one photo before exporting.');

  const firstImg = await loadImage(sequence[0].dataUrl);
  const { width, height } = getOutputDimensions(
    firstImg.naturalWidth || firstImg.width,
    firstImg.naturalHeight || firstImg.height,
    transform,
    maxLongEdge
  );

  const canvas = document.createElement('canvas');
  const gif = GIFEncoder();
  let totalDurationMs = 0;

  for (let i = 0; i < sequence.length; i++) {
    const f = sequence[i];
    onProgress?.({
      phase: labels?.encodeGif
        ? labels.encodeGif(i + 1, sequence.length)
        : `Encoding GIF frame ${i + 1} of ${sequence.length}`,
      progress: i / sequence.length,
    });

    const img = i === 0 ? firstImg : await loadImage(f.dataUrl);
    renderTransformedFrameToCanvas(img, transform, canvas, width, height);

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    const imageData = ctx.getImageData(0, 0, width, height);

    const palette = quantize(imageData.data, 256, { format: 'rgb444' });
    const indexed = applyPalette(imageData.data, palette, 'rgb444');

    const delayMs = Math.max(20, Math.round(f.durationMs / 10) * 10);
    totalDurationMs += delayMs;

    gif.writeFrame(indexed, width, height, {
      palette,
      delay: delayMs,
      repeat: 0,
    });

    await yieldFrame();
  }

  gif.finish();
  onProgress?.({ phase: labels?.finalizeGif ?? 'Finalizing GIF', progress: 1 });

  const bytes = gif.bytes();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);

  return {
    blob: new Blob([copy.buffer], { type: 'image/gif' }),
    width,
    height,
    durationMs: totalDurationMs,
    frameCount: sequence.length,
  };
}

/**
 * Client-side H.264 MP4 encoding using WebCodecs + mp4-muxer.
 * Works locally in Android Chrome, desktop Chrome/Edge/Safari, and iOS Safari 16.4+
 * without uploading frames or relying on server ffmpeg.
 */
async function encodeMp4WebCodecs(
  sequence: StopMotionFrame[],
  firstImg: HTMLImageElement,
  transform: FrameTransform,
  width: number,
  height: number,
  onProgress?: (p: ExportProgress) => void,
  labels?: ExportLabels
): Promise<{ blob: Blob; durationMs: number; ext: 'mp4' } | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return null;
  }

  const candidateCodecs = [
    'avc1.42001f', // Baseline L3.1 (very wide mobile support)
    'avc1.42E01F',
    'avc1.4d002a', // Main L4.2
    'avc1.640028', // High L4.0
  ];

  // Choose an appropriate bitrate for resolution
  const bitrate = Math.max(1_200_000, Math.min(8_000_000, Math.round(width * height * 5.2)));

  let chosenConfig: VideoEncoderConfig | null = null;
  for (const codec of candidateCodecs) {
    try {
      const cfg: VideoEncoderConfig = {
        codec,
        width,
        height,
        bitrate,
        framerate: 30,
      };
      const support = await VideoEncoder.isConfigSupported(cfg);
      if (support.supported) {
        chosenConfig = support.config ?? cfg;
        break;
      }
    } catch {
      // try next profile
    }
  }

  if (!chosenConfig) return null;

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width,
      height,
    },
    fastStart: 'in-memory',
  });

  let encodeError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err));
    },
  });

  encoder.configure(chosenConfig);

  const canvas = document.createElement('canvas');
  let currentUs = 0;

  try {
    for (let i = 0; i < sequence.length; i++) {
      if (encodeError) throw encodeError;

      const f = sequence[i];
      onProgress?.({
        phase: labels?.encodeMp4
          ? labels.encodeMp4(i + 1, sequence.length)
          : `Encoding MP4 frame ${i + 1} of ${sequence.length}`,
        progress: (i / sequence.length) * 0.9,
      });

      const img = i === 0 ? firstImg : await loadImage(f.dataUrl);
      renderTransformedFrameToCanvas(img, transform, canvas, width, height);

      const durMs = Math.max(30, Math.min(10000, Math.round(f.durationMs)));
      const durUs = durMs * 1000;

      const frame = new VideoFrame(canvas, {
        timestamp: currentUs,
        duration: durUs,
      });

      encoder.encode(frame, { keyFrame: i === 0 || i % 15 === 0 });
      frame.close();

      currentUs += durUs;

      // Throttle queue slightly so mobile encoders stay responsive
      if (encoder.encodeQueueSize > 6) {
        await new Promise<void>((resolve) => {
          const check = () => {
            if (encoder.encodeQueueSize <= 2 || encodeError) resolve();
            else setTimeout(check, 10);
          };
          check();
        });
      } else {
        await yieldFrame();
      }
    }

    await encoder.flush();
    if (encodeError) throw encodeError;
  } finally {
    try {
      encoder.close();
    } catch {
      // ignore
    }
  }

  muxer.finalize();
  if (!target.buffer || target.buffer.byteLength < 64) {
    return null;
  }

  return {
    blob: new Blob([target.buffer], { type: 'video/mp4' }),
    durationMs: Math.round(currentUs / 1000),
    ext: 'mp4',
  };
}

/**
 * Fallback 2: Server-side ffmpeg H.264 MP4 encoder (when running on Express backend).
 */
async function encodeMp4Server(
  sequence: StopMotionFrame[],
  firstImg: HTMLImageElement,
  transform: FrameTransform,
  width: number,
  height: number,
  onProgress?: (p: ExportProgress) => void,
  labels?: ExportLabels
): Promise<{ blob: Blob; durationMs: number; ext: 'mp4' }> {
  const canvas = document.createElement('canvas');
  const formData = new FormData();
  const durations: number[] = [];
  let totalDurationMs = 0;

  for (let i = 0; i < sequence.length; i++) {
    const f = sequence[i];
    onProgress?.({
      phase: labels?.encodeMp4
        ? labels.encodeMp4(i + 1, sequence.length)
        : `Preparing MP4 frame ${i + 1} of ${sequence.length}`,
      progress: (i / sequence.length) * 0.65,
    });
    const img = i === 0 ? firstImg : await loadImage(f.dataUrl);
    renderTransformedFrameToCanvas(img, transform, canvas, width, height);
    const jpeg = await canvasToJpegBlob(canvas, 0.82);
    formData.append('frames', jpeg, `frame_${String(i).padStart(4, '0')}.jpg`);
    const d = Math.max(30, Math.min(10000, Math.round(f.durationMs)));
    durations.push(d);
    totalDurationMs += d;
    await yieldFrame();
  }

  formData.append('durations', JSON.stringify(durations));
  onProgress?.({ phase: labels?.encodeMp4Server ?? 'Encoding H.264 MP4 video', progress: 0.78 });

  const resp = await fetch('/api/export/mp4', {
    method: 'POST',
    body: formData,
  });

  if (!resp.ok) {
    const data = await readJsonSafe(resp);
    if (typeof data?.error === 'string') throw new Error(data.error);
    throw new Error(`Server MP4 export failed (status ${resp.status}).`);
  }

  const contentType = resp.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('video/mp4')) {
    throw new Error('Server MP4 encoder unavailable.');
  }

  const blob = await resp.blob();
  return { blob, durationMs: totalDurationMs, ext: 'mp4' };
}

/**
 * Fallback 3: Real-time canvas MediaRecorder (Safari outputs mp4, older Chrome/Firefox outputs webm).
 */
async function encodeVideoMediaRecorder(
  sequence: StopMotionFrame[],
  firstImg: HTMLImageElement,
  transform: FrameTransform,
  width: number,
  height: number,
  onProgress?: (p: ExportProgress) => void,
  labels?: ExportLabels
): Promise<{ blob: Blob; durationMs: number; ext: 'mp4' | 'webm' }> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Video export is not supported in this browser. Try Save GIF instead.');
  }

  const mimeCandidates: { mime: string; ext: 'mp4' | 'webm' }[] = [
    { mime: 'video/mp4;codecs=avc1', ext: 'mp4' },
    { mime: 'video/mp4', ext: 'mp4' },
    { mime: 'video/webm;codecs=vp9', ext: 'webm' },
    { mime: 'video/webm;codecs=vp8', ext: 'webm' },
    { mime: 'video/webm', ext: 'webm' },
  ];

  const picked = mimeCandidates.find((c) => MediaRecorder.isTypeSupported(c.mime));
  if (!picked) {
    throw new Error('Video export is not supported in this browser. Try Save GIF instead.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const stream = canvas.captureStream(30);
  const recorder = new MediaRecorder(stream, {
    mimeType: picked.mime,
    videoBitsPerSecond: Math.max(1_200_000, Math.min(6_000_000, width * height * 4)),
  });

  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const donePromise = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: picked.mime.split(';')[0] }));
    recorder.onerror = () => reject(new Error('Could not record video in browser.'));
  });

  recorder.start();
  let totalDurationMs = 0;

  for (let i = 0; i < sequence.length; i++) {
    const f = sequence[i];
    onProgress?.({
      phase: labels?.encodeMp4
        ? labels.encodeMp4(i + 1, sequence.length)
        : `Encoding MP4 frame ${i + 1} of ${sequence.length}`,
      progress: i / sequence.length,
    });
    const img = i === 0 ? firstImg : await loadImage(f.dataUrl);
    renderTransformedFrameToCanvas(img, transform, canvas, width, height);
    const waitMs = Math.max(40, Math.min(10000, Math.round(f.durationMs)));
    totalDurationMs += waitMs;
    await new Promise((r) => setTimeout(r, waitMs));
  }

  recorder.stop();
  const blob = await donePromise;
  return { blob, durationMs: totalDurationMs, ext: picked.ext };
}

export async function encodeMp4(
  frames: StopMotionFrame[],
  transform: FrameTransform,
  maxLongEdge: ExportResolution,
  playbackMode: PlaybackMode,
  onProgress?: (p: ExportProgress) => void,
  labels?: ExportLabels
): Promise<{
  blob: Blob;
  width: number;
  height: number;
  durationMs: number;
  frameCount: number;
  ext: 'mp4' | 'webm';
}> {
  const sequence = expandPlaybackFrames(frames, playbackMode);
  if (sequence.length === 0) throw new Error('Add at least one photo before exporting.');

  onProgress?.({ phase: labels?.prepMp4 ?? 'Preparing MP4', progress: 0 });
  const firstImg = await loadImage(sequence[0].dataUrl);
  const { width, height } = getOutputDimensions(
    firstImg.naturalWidth || firstImg.width,
    firstImg.naturalHeight || firstImg.height,
    transform,
    maxLongEdge
  );

  // 1) Try client-side WebCodecs + mp4-muxer (fastest, works on static hosts too!)
  try {
    const clientRes = await encodeMp4WebCodecs(
      sequence,
      firstImg,
      transform,
      width,
      height,
      onProgress,
      labels
    );
    if (clientRes) {
      onProgress?.({ phase: labels?.mp4Ready ?? 'MP4 ready', progress: 1 });
      return {
        blob: clientRes.blob,
        width,
        height,
        durationMs: clientRes.durationMs,
        frameCount: sequence.length,
        ext: clientRes.ext,
      };
    }
  } catch (err) {
    console.warn('Client WebCodecs MP4 failed, falling back:', err);
  }

  // 2) Try Express server ffmpeg encoder
  try {
    const serverRes = await encodeMp4Server(
      sequence,
      firstImg,
      transform,
      width,
      height,
      onProgress,
      labels
    );
    onProgress?.({ phase: labels?.mp4Ready ?? 'MP4 ready', progress: 1 });
    return {
      blob: serverRes.blob,
      width,
      height,
      durationMs: serverRes.durationMs,
      frameCount: sequence.length,
      ext: serverRes.ext,
    };
  } catch (err) {
    console.warn('Server MP4 encoder unavailable, falling back to MediaRecorder:', err);
  }

  // 3) Final fallback: browser MediaRecorder
  const recRes = await encodeVideoMediaRecorder(
    sequence,
    firstImg,
    transform,
    width,
    height,
    onProgress,
    labels
  );
  onProgress?.({ phase: labels?.mp4Ready ?? 'MP4 ready', progress: 1 });
  return {
    blob: recRes.blob,
    width,
    height,
    durationMs: recRes.durationMs,
    frameCount: sequence.length,
    ext: recRes.ext,
  };
}

export async function publishToPartyWall(options: {
  gifBlob?: Blob | null;
  mp4Blob?: Blob | null;
  title: string;
  creator: string;
  width: number;
  height: number;
  frameCount: number;
  durationMs: number;
}): Promise<PartyItem> {
  const form = new FormData();
  if (options.gifBlob) {
    form.append('gif', options.gifBlob, 'animation.gif');
  }
  if (options.mp4Blob) {
    form.append('mp4', options.mp4Blob, 'animation.mp4');
  }
  form.append('title', options.title);
  form.append('creator', options.creator);
  form.append('width', String(options.width));
  form.append('height', String(options.height));
  form.append('frameCount', String(options.frameCount));
  form.append('durationMs', String(options.durationMs));

  const res = await fetch('/api/party/items', {
    method: 'POST',
    body: form,
  });

  const payload = await readJsonSafe(res);

  if (!res.ok) {
    if (typeof payload?.error === 'string') {
      throw new Error(payload.error);
    }
    if (res.status === 413) {
      throw new Error('GIF is too large to upload. Try 480px size or fewer frames.');
    }
    throw new Error(`Could not post to the GIF Party wall (status ${res.status}).`);
  }

  if (!payload || !payload.item || typeof payload.item !== 'object') {
    throw new Error('The GIF Party server returned an unexpected response. Make sure the app server is running and refresh.');
  }

  return payload.item as PartyItem;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
