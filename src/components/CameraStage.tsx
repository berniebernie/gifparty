import { useCallback, useEffect, useImperativeHandle, useRef, useState, forwardRef } from 'react';
import {
  Camera,
  Upload,
  Sparkles,
  RefreshCw,
  AlertCircle,
  Trash2,
  Play,
  Square,
  Layers,
} from 'lucide-react';
import {
  DEFAULT_CAMERA_CONTROLS,
  type CameraControlStatus,
  type CornerActionId,
  type FrameTransform,
  type OnionSkinSettings,
  type PlaybackMode,
  type StopMotionFrame,
  type TriggerSettings,
} from '../types/stopmotion';
import {
  captureVideoFrame,
  expandPlaybackFrames,
  getOutputDimensions,
  loadImage,
  renderTransformedFrameToCanvas,
} from '../lib/imageUtils';
import { useI18n } from '../lib/i18n';

export type DetectorPhase = 'idle' | 'watching' | 'moving' | 'settling' | 'cooldown';

interface ExtendedTrackCapabilities extends MediaTrackCapabilities {
  focusMode?: string[];
  focusDistance?: { min: number; max: number; step?: number };
  exposureMode?: string[];
  exposureCompensation?: { min: number; max: number; step?: number };
  whiteBalanceMode?: string[];
}

interface ExtendedTrackSettings extends MediaTrackSettings {
  focusMode?: string;
  focusDistance?: number;
  exposureMode?: string;
  exposureTime?: number;
  iso?: number;
  exposureCompensation?: number;
  whiteBalanceMode?: string;
}

function inspectTrackControls(track: MediaStreamTrack | null): CameraControlStatus {
  if (!track) return DEFAULT_CAMERA_CONTROLS;
  const caps = (track.getCapabilities?.() ?? {}) as ExtendedTrackCapabilities;
  const settings = (track.getSettings?.() ?? {}) as ExtendedTrackSettings;

  const focusSupported = Array.isArray(caps.focusMode) && caps.focusMode.includes('manual');
  const exposureSupported =
    Array.isArray(caps.exposureMode) && caps.exposureMode.includes('manual');
  const whiteBalanceSupported =
    Array.isArray(caps.whiteBalanceMode) && caps.whiteBalanceMode.includes('manual');

  const ec = caps.exposureCompensation;
  const hasEc =
    Boolean(ec) && typeof ec!.min === 'number' && typeof ec!.max === 'number' && ec!.max > ec!.min;

  return {
    focusSupported,
    focusLocked: focusSupported && settings.focusMode === 'manual',
    exposureSupported,
    exposureLocked: exposureSupported && settings.exposureMode === 'manual',
    exposureCompMin: hasEc ? ec!.min : null,
    exposureCompMax: hasEc ? ec!.max : null,
    exposureCompStep: hasEc && typeof ec!.step === 'number' && ec!.step > 0 ? ec!.step : 0.1,
    exposureCompValue:
      hasEc && typeof settings.exposureCompensation === 'number'
        ? settings.exposureCompensation
        : hasEc
          ? 0
          : null,
    whiteBalanceSupported,
    whiteBalanceLocked: whiteBalanceSupported && settings.whiteBalanceMode === 'manual',
  };
}

const CORNER_DWELL_MS = 500;
const CORNER_COOLDOWN_MS = 1400;
const EMPTY_CORNER_PROGRESS: Record<CornerActionId, number> = { tl: 0, tr: 0, bl: 0, br: 0 };

export interface CameraStageHandle {
  captureNow: () => { dataUrl: string; width: number; height: number } | null;
  isCameraReady: () => boolean;
  toggleFocusLock: () => Promise<void>;
  toggleExposureLock: () => Promise<void>;
  setExposureCompensation: (value: number) => Promise<void>;
}

interface CameraStageProps {
  frames: StopMotionFrame[];
  activeFrameIndex: number;
  transform: FrameTransform;
  playbackMode: PlaybackMode;
  isPlaying: boolean;
  onStopPlaying: () => void;
  onion: OnionSkinSettings;
  peekLastFrame: boolean;
  showGrid: boolean;
  facingMode: 'environment' | 'user';
  selectedDeviceId: string | null;
  onDevicesChange: (devices: MediaDeviceInfo[]) => void;
  trigger: TriggerSettings;
  triggerArmed: boolean;
  countdownValue: number | null;
  countdownTotal: number;
  flashSeq: number;
  onAutoCapture: () => void;
  onImportPhotos: () => void;
  onLoadSample: () => void;
  onMotionTelemetry: (level: number, phase: DetectorPhase, settleProgress: number) => void;
  onPlaybackIndexChange?: (idx: number) => void;
  onCornerAction: (action: CornerActionId) => void;
  onCameraControlsChange: (controls: CameraControlStatus) => void;
  cornerSnapPending: boolean;
}

export const CameraStage = forwardRef<CameraStageHandle, CameraStageProps>(function CameraStage(
  {
    frames,
    activeFrameIndex,
    transform,
    playbackMode,
    isPlaying,
    onStopPlaying,
    onion,
    peekLastFrame,
    showGrid,
    facingMode,
    selectedDeviceId,
    onDevicesChange,
    trigger,
    triggerArmed,
    countdownValue,
    countdownTotal,
    flashSeq,
    onAutoCapture,
    onImportPhotos,
    onLoadSample,
    onMotionTelemetry,
    onPlaybackIndexChange,
    onCornerAction,
    onCameraControlsChange,
    cornerSnapPending,
  },
  ref
) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const playbackCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const prevGrayRef = useRef<Float32Array | null>(null);
  const detectorStateRef = useRef<{
    phase: DetectorPhase;
    lastMotionAt: number;
    cooldownUntil: number;
    sawMotion: boolean;
  }>({
    phase: 'idle',
    lastMotionAt: 0,
    cooldownUntil: 0,
    sawMotion: false,
  });
  const cornerStateRef = useRef<{
    dwellStart: Record<CornerActionId, number | null>;
    cooldownUntil: number;
  }>({
    dwellStart: { tl: null, tr: null, bl: null, br: null },
    cooldownUntil: 0,
  });

  const [cameraState, setCameraState] = useState<'idle' | 'starting' | 'ready' | 'error'>('idle');
  const [cameraErrorKey, setCameraErrorKey] = useState<string>('');
  const [showFlash, setShowFlash] = useState(false);
  const [cornerProgress, setCornerProgress] =
    useState<Record<CornerActionId, number>>(EMPTY_CORNER_PROGRESS);
  const [cornerFlash, setCornerFlash] = useState<CornerActionId | null>(null);
  const cornerFlashTimerRef = useRef<number | null>(null);

  const onAutoCaptureRef = useRef(onAutoCapture);
  onAutoCaptureRef.current = onAutoCapture;
  const onMotionTelemetryRef = useRef(onMotionTelemetry);
  onMotionTelemetryRef.current = onMotionTelemetry;
  const onCornerActionRef = useRef(onCornerAction);
  onCornerActionRef.current = onCornerAction;
  const onCameraControlsChangeRef = useRef(onCameraControlsChange);
  onCameraControlsChangeRef.current = onCameraControlsChange;
  const triggerRef = useRef(trigger);
  triggerRef.current = trigger;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  const isMirrored = facingMode === 'user' && !selectedDeviceId;
  const isMirroredRef = useRef(isMirrored);
  isMirroredRef.current = isMirrored;

  const getVideoTrack = useCallback((): MediaStreamTrack | null => {
    return streamRef.current?.getVideoTracks?.()[0] ?? null;
  }, []);

  const syncCameraControls = useCallback(() => {
    onCameraControlsChangeRef.current(inspectTrackControls(getVideoTrack()));
  }, [getVideoTrack]);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    onCameraControlsChangeRef.current(DEFAULT_CAMERA_CONTROLS);
  }, []);

  const startCamera = useCallback(async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraState('error');
      setCameraErrorKey('capture.cameraUnsupported');
      return;
    }

    stopStream();
    setCameraState('starting');
    setCameraErrorKey('');

    try {
      const videoConstraints: MediaTrackConstraints = selectedDeviceId
        ? {
            deviceId: { exact: selectedDeviceId },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          }
        : {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          };

      const stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false,
      });

      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play();
      }
      setCameraState('ready');
      prevGrayRef.current = null;
      syncCameraControls();

      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        onDevicesChange(list.filter((d) => d.kind === 'videoinput'));
      } catch {
        // Ignore enumerate errors
      }
    } catch (err) {
      const key =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'capture.cameraBlocked'
          : err instanceof DOMException && err.name === 'NotFoundError'
            ? 'capture.cameraNotFound'
            : 'capture.cameraGenericError';
      setCameraState('error');
      setCameraErrorKey(key);
    }
  }, [facingMode, selectedDeviceId, stopStream, onDevicesChange]);

  useEffect(() => {
    void startCamera();
    return () => {
      stopStream();
    };
  }, [startCamera, stopStream]);

  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    const shouldLock = cameraState === 'ready' || triggerArmed;
    if (!shouldLock || !('wakeLock' in navigator)) return;

    const reqLock = async () => {
      try {
        lock = await (
          navigator as Navigator & {
            wakeLock: { request: (mode: 'screen') => Promise<WakeLockSentinel> };
          }
        ).wakeLock.request('screen');
      } catch {
        // Ignore unsupported wake lock errors
      }
    };
    void reqLock();

    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void reqLock();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      lock?.release().catch(() => {});
    };
  }, [cameraState, triggerArmed]);

  useEffect(() => {
    if (flashSeq === 0) return;
    setShowFlash(true);
    // Pause corner triggers briefly so the white shutter flash never misfires them
    cornerStateRef.current.cooldownUntil = Math.max(
      cornerStateRef.current.cooldownUntil,
      performance.now() + 1200
    );
    cornerStateRef.current.dwellStart = { tl: null, tr: null, bl: null, br: null };
    setCornerProgress(EMPTY_CORNER_PROGRESS);
    const timer = setTimeout(() => setShowFlash(false), 230);
    return () => clearTimeout(timer);
  }, [flashSeq]);

  useEffect(() => {
    return () => {
      if (cornerFlashTimerRef.current !== null) {
        window.clearTimeout(cornerFlashTimerRef.current);
      }
    };
  }, []);

  const toggleFocusLock = useCallback(async () => {
    const track = getVideoTrack();
    if (!track) return;
    const caps = (track.getCapabilities?.() ?? {}) as ExtendedTrackCapabilities;
    const settings = (track.getSettings?.() ?? {}) as ExtendedTrackSettings;
    if (!Array.isArray(caps.focusMode) || !caps.focusMode.includes('manual')) return;

    const currentlyLocked = settings.focusMode === 'manual';
    try {
      if (currentlyLocked) {
        const unlockMode = caps.focusMode.includes('continuous')
          ? 'continuous'
          : caps.focusMode.includes('single-shot')
            ? 'single-shot'
            : caps.focusMode[0];
        await track.applyConstraints({
          advanced: [{ focusMode: unlockMode } as MediaTrackConstraintSet],
        });
      } else {
        const adv: Record<string, unknown> = { focusMode: 'manual' };
        if (typeof settings.focusDistance === 'number' && caps.focusDistance) {
          adv.focusDistance = settings.focusDistance;
        }
        try {
          await track.applyConstraints({ advanced: [adv as MediaTrackConstraintSet] });
        } catch {
          await track.applyConstraints({
            advanced: [{ focusMode: 'manual' } as MediaTrackConstraintSet],
          });
        }
      }
    } catch {
      // Browser/device rejected focus constraint — re-sync actual state below
    }
    syncCameraControls();
  }, [getVideoTrack, syncCameraControls]);

  const toggleExposureLock = useCallback(async () => {
    const track = getVideoTrack();
    if (!track) return;
    const caps = (track.getCapabilities?.() ?? {}) as ExtendedTrackCapabilities;
    const settings = (track.getSettings?.() ?? {}) as ExtendedTrackSettings;
    if (!Array.isArray(caps.exposureMode) || !caps.exposureMode.includes('manual')) return;

    const currentlyLocked = settings.exposureMode === 'manual';
    try {
      if (currentlyLocked) {
        const unlockMode = caps.exposureMode.includes('continuous')
          ? 'continuous'
          : caps.exposureMode.includes('single-shot')
            ? 'single-shot'
            : caps.exposureMode[0];
        await track.applyConstraints({
          advanced: [{ exposureMode: unlockMode } as MediaTrackConstraintSet],
        });
      } else {
        const adv: Record<string, unknown> = { exposureMode: 'manual' };
        if (typeof settings.exposureTime === 'number') adv.exposureTime = settings.exposureTime;
        if (typeof settings.iso === 'number') adv.iso = settings.iso;
        try {
          await track.applyConstraints({ advanced: [adv as MediaTrackConstraintSet] });
        } catch {
          await track.applyConstraints({
            advanced: [{ exposureMode: 'manual' } as MediaTrackConstraintSet],
          });
        }
      }
    } catch {
      // Browser/device rejected exposure constraint — re-sync actual state below
    }
    syncCameraControls();
  }, [getVideoTrack, syncCameraControls]);

  const setExposureCompensation = useCallback(
    async (value: number) => {
      const track = getVideoTrack();
      if (!track) return;
      const caps = (track.getCapabilities?.() ?? {}) as ExtendedTrackCapabilities;
      const ec = caps.exposureCompensation;
      if (!ec || typeof ec.min !== 'number' || typeof ec.max !== 'number') return;
      const clamped = Math.max(ec.min, Math.min(ec.max, value));
      try {
        await track.applyConstraints({
          advanced: [{ exposureCompensation: clamped } as MediaTrackConstraintSet],
        });
      } catch {
        // Ignore unsupported runtime constraint errors
      }
      syncCameraControls();
    },
    [getVideoTrack, syncCameraControls]
  );

  useImperativeHandle(
    ref,
    () => ({
      captureNow: () => {
        const video = videoRef.current;
        if (!video || cameraState !== 'ready' || video.videoWidth === 0) return null;
        return captureVideoFrame(video, 1080, 0.86);
      },
      isCameraReady: () => cameraState === 'ready',
      toggleFocusLock,
      toggleExposureLock,
      setExposureCompensation,
    }),
    [cameraState, toggleFocusLock, toggleExposureLock, setExposureCompensation]
  );

  useEffect(() => {
    if (!isPlaying || frames.length === 0) return;
    const canvas = playbackCanvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    let timerId: number | null = null;
    const sequence = expandPlaybackFrames(frames, playbackMode);
    let idx = 0;

    const imgCache = new Map<string, HTMLImageElement>();

    const getImg = async (frame: StopMotionFrame): Promise<HTMLImageElement> => {
      const cached = imgCache.get(frame.id);
      if (cached) return cached;
      const loaded = await loadImage(frame.dataUrl);
      imgCache.set(frame.id, loaded);
      return loaded;
    };

    const tick = async () => {
      if (cancelled) return;
      const current = sequence[idx % sequence.length];
      try {
        const img = await getImg(current);
        if (cancelled) return;
        const dims = getOutputDimensions(
          img.naturalWidth || img.width,
          img.naturalHeight || img.height,
          transform,
          960
        );
        renderTransformedFrameToCanvas(img, transform, canvas, dims.width, dims.height);
      } catch {
        // Skip broken frame
      }

      const originalIdx = frames.findIndex((f) => f.id === current.id);
      if (originalIdx >= 0) onPlaybackIndexChange?.(originalIdx);

      idx = (idx + 1) % sequence.length;
      timerId = window.setTimeout(tick, Math.max(30, current.durationMs));
    };

    void tick();

    return () => {
      cancelled = true;
      if (timerId !== null) clearTimeout(timerId);
    };
  }, [isPlaying, frames, playbackMode, transform, onPlaybackIndexChange]);

  useEffect(() => {
    const isMotionMode = trigger.mode === 'motion-settle';
    const cornersActive = trigger.cornerControlEnabled;
    // Keep sampling active when hands-free motion mode OR 4-corner gesture control is enabled.
    // During playback, keep sampling only if cornersActive so bottom-left can stop playback.
    const samplingActive =
      cameraState === 'ready' && ((isMotionMode && !isPlaying) || cornersActive);

    if (!samplingActive) {
      detectorStateRef.current = {
        phase: 'idle',
        lastMotionAt: 0,
        cooldownUntil: 0,
        sawMotion: false,
      };
      cornerStateRef.current = {
        dwellStart: { tl: null, tr: null, bl: null, br: null },
        cooldownUntil: 0,
      };
      prevGrayRef.current = null;
      onMotionTelemetryRef.current(0, 'idle', 0);
      setCornerProgress(EMPTY_CORNER_PROGRESS);
      return;
    }

    if (!sampleCanvasRef.current) {
      sampleCanvasRef.current = document.createElement('canvas');
      sampleCanvasRef.current.width = 64;
      sampleCanvasRef.current.height = 48;
    }
    const sCanvas = sampleCanvasRef.current;
    const sCtx = sCanvas.getContext('2d', { willReadFrequently: true });
    if (!sCtx) return;

    detectorStateRef.current = {
      phase: triggerArmed && isMotionMode && !isPlaying ? 'watching' : 'idle',
      lastMotionAt: 0,
      cooldownUntil: triggerArmed ? performance.now() + 700 : 0,
      sawMotion: false,
    };
    cornerStateRef.current = {
      dwellStart: { tl: null, tr: null, bl: null, br: null },
      cooldownUntil: performance.now() + 650,
    };

    let rafId = 0;
    let lastSampleAt = 0;
    let smoothedLevel = 0;
    let lastReportedProgress = { ...EMPTY_CORNER_PROGRESS };

    const updateCornerProgressUi = (next: Record<CornerActionId, number>) => {
      const changed =
        Math.abs(next.tl - lastReportedProgress.tl) > 0.04 ||
        Math.abs(next.tr - lastReportedProgress.tr) > 0.04 ||
        Math.abs(next.bl - lastReportedProgress.bl) > 0.04 ||
        Math.abs(next.br - lastReportedProgress.br) > 0.04 ||
        (next.tl === 0 && lastReportedProgress.tl !== 0) ||
        (next.tr === 0 && lastReportedProgress.tr !== 0) ||
        (next.bl === 0 && lastReportedProgress.bl !== 0) ||
        (next.br === 0 && lastReportedProgress.br !== 0);
      if (changed) {
        lastReportedProgress = { ...next };
        setCornerProgress(next);
      }
    };

    const loop = (now: number) => {
      rafId = requestAnimationFrame(loop);
      if (now - lastSampleAt < 85) return;
      lastSampleAt = now;

      const video = videoRef.current;
      if (!video || video.videoWidth === 0 || video.readyState < 2) return;

      sCtx.drawImage(video, 0, 0, 64, 48);
      const data = sCtx.getImageData(0, 0, 64, 48).data;
      const gray = new Float32Array(64 * 48);
      for (let i = 0; i < 64 * 48; i++) {
        const p = i * 4;
        gray[i] = (0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]) / 255;
      }

      const prev = prevGrayRef.current;
      prevGrayRef.current = gray;
      if (!prev) return;

      const cfg = triggerRef.current;
      const playingNow = isPlayingRef.current;

      // 1) Hands-free 4-corner gesture zones (mirror X when front camera preview is mirrored)
      if (cfg.cornerControlEnabled) {
        const cst = cornerStateRef.current;
        if (now < cst.cooldownUntil) {
          cst.dwellStart = { tl: null, tr: null, bl: null, br: null };
          updateCornerProgressUi(EMPTY_CORNER_PROGRESS);
        } else {
          const mirror = isMirroredRef.current;
          const sums: Record<CornerActionId, number> = { tl: 0, tr: 0, bl: 0, br: 0 };
          const changed: Record<CornerActionId, number> = { tl: 0, tr: 0, bl: 0, br: 0 };
          const counts: Record<CornerActionId, number> = { tl: 0, tr: 0, bl: 0, br: 0 };

          for (let y = 0; y < 48; y++) {
            const isTop = y < 14;
            const isBottom = y >= 34;
            if (!isTop && !isBottom) continue;
            const row = y * 64;
            for (let x = 0; x < 64; x++) {
              const sx = mirror ? 63 - x : x;
              const isLeft = sx < 18;
              const isRight = sx >= 46;
              if (!isLeft && !isRight) continue;
              const key: CornerActionId = isTop
                ? isLeft
                  ? 'tl'
                  : 'tr'
                : isLeft
                  ? 'bl'
                  : 'br';
              const d = Math.abs(gray[row + x] - prev[row + x]);
              sums[key] += d;
              if (d > 0.06) changed[key]++;
              counts[key]++;
            }
          }

          const nextProg: Record<CornerActionId, number> = { tl: 0, tr: 0, bl: 0, br: 0 };
          const activeCorners: CornerActionId[] = playingNow ? ['bl'] : ['tl', 'tr', 'bl', 'br'];
          let triggeredCorner: CornerActionId | null = null;

          // Pick the single strongest active corner if multiple register simultaneously
          let bestKey: CornerActionId | null = null;
          let bestLevel = 0;
          for (const key of activeCorners) {
            const cnt = Math.max(1, counts[key]);
            const level = Math.min(1, (changed[key] / cnt) * 0.85 + (sums[key] / cnt) * 1.6);
            if (level >= cfg.cornerThreshold && level > bestLevel) {
              bestLevel = level;
              bestKey = key;
            }
          }

          for (const key of ['tl', 'tr', 'bl', 'br'] as CornerActionId[]) {
            if (key === bestKey) {
              const start = cst.dwellStart[key] ?? now;
              cst.dwellStart[key] = start;
              const progress = Math.min(1, (now - start) / CORNER_DWELL_MS);
              nextProg[key] = progress;
              if (progress >= 1 && !triggeredCorner) {
                triggeredCorner = key;
              }
            } else {
              cst.dwellStart[key] = null;
            }
          }

          if (triggeredCorner) {
            cst.dwellStart = { tl: null, tr: null, bl: null, br: null };
            // Give the top-left corner extra cooldown to cover its 0.5s post-activation snap delay
            cst.cooldownUntil =
              now + (triggeredCorner === 'tl' ? CORNER_COOLDOWN_MS + 550 : CORNER_COOLDOWN_MS);
            updateCornerProgressUi(EMPTY_CORNER_PROGRESS);
            setCornerFlash(triggeredCorner);
            if (cornerFlashTimerRef.current !== null) {
              window.clearTimeout(cornerFlashTimerRef.current);
            }
            cornerFlashTimerRef.current = window.setTimeout(() => setCornerFlash(null), 460);
            onCornerActionRef.current(triggeredCorner);
            return;
          } else {
            updateCornerProgressUi(nextProg);
          }
        }
      }

      // 2) Full-frame hands-free motion-settle capture detector
      if (cfg.mode !== 'motion-settle' || playingNow) {
        return;
      }

      const minX = cfg.centerZoneOnly ? 12 : 0;
      const maxX = cfg.centerZoneOnly ? 52 : 64;
      const minY = cfg.centerZoneOnly ? 9 : 0;
      const maxY = cfg.centerZoneOnly ? 39 : 48;

      let diffSum = 0;
      let changedPixels = 0;
      let count = 0;
      for (let y = minY; y < maxY; y++) {
        const row = y * 64;
        for (let x = minX; x < maxX; x++) {
          const d = Math.abs(gray[row + x] - prev[row + x]);
          diffSum += d;
          if (d > 0.06) changedPixels++;
          count++;
        }
      }
      const meanDiff = diffSum / Math.max(1, count);
      const changedRatio = changedPixels / Math.max(1, count);
      const rawLevel = Math.min(1, changedRatio * 0.75 + meanDiff * 1.6);
      smoothedLevel = smoothedLevel * 0.35 + rawLevel * 0.65;

      if (!triggerArmed) {
        onMotionTelemetryRef.current(smoothedLevel, 'idle', 0);
        return;
      }

      const st = detectorStateRef.current;

      if (now < st.cooldownUntil) {
        st.phase = 'cooldown';
        onMotionTelemetryRef.current(smoothedLevel, 'cooldown', 0);
        return;
      }

      if (smoothedLevel >= cfg.motionThreshold) {
        st.sawMotion = true;
        st.lastMotionAt = now;
        st.phase = 'moving';
        onMotionTelemetryRef.current(smoothedLevel, 'moving', 0);
      } else if (st.sawMotion) {
        const elapsed = (now - st.lastMotionAt) / 1000;
        const progress = Math.min(1, elapsed / Math.max(0.3, cfg.settleSeconds));
        if (progress >= 1) {
          st.sawMotion = false;
          st.phase = 'cooldown';
          st.cooldownUntil = now + cfg.cooldownSeconds * 1000;
          prevGrayRef.current = null;
          smoothedLevel = 0;
          onMotionTelemetryRef.current(0, 'cooldown', 0);
          onAutoCaptureRef.current();
          return;
        }
        st.phase = 'settling';
        onMotionTelemetryRef.current(smoothedLevel, 'settling', progress);
      } else {
        st.phase = 'watching';
        onMotionTelemetryRef.current(smoothedLevel, 'watching', 0);
      }
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [trigger.mode, trigger.cornerControlEnabled, triggerArmed, cameraState, isPlaying]);

  const onionFrames = (() => {
    if (!onion.enabled || frames.length === 0 || isPlaying) return [];
    const endIdx = frames.length - 1;
    const list: { frame: StopMotionFrame; layerOpacity: number; age: number }[] = [];
    for (let i = 0; i < onion.framesCount; i++) {
      const idx = endIdx - i;
      if (idx < 0) break;
      const decay = i === 0 ? 1 : i === 1 ? 0.58 : 0.34;
      list.push({
        frame: frames[idx],
        layerOpacity: Math.max(0.08, onion.opacity * decay),
        age: i,
      });
    }
    return list.reverse();
  })();

  const lastFrame = frames[frames.length - 1] ?? frames[activeFrameIndex] ?? null;

  const countdownProgress =
    countdownValue !== null && countdownTotal > 0
      ? Math.max(0, Math.min(1, countdownValue / countdownTotal))
      : 0;
  const ringCircumference = 2 * Math.PI * 52;

  const cornerDefs: {
    id: CornerActionId;
    posClass: string;
    label: string;
    icon: typeof Camera;
    accent: string;
    activeBg: string;
    barColor: string;
  }[] = [
    {
      id: 'tl',
      posClass: 'top-1.5 left-1.5',
      label: t('capture.cornerSnap'),
      icon: Camera,
      accent: 'border-white/25 text-white/90',
      activeBg: 'border-amber-400 bg-amber-500/30 text-white',
      barColor: 'bg-amber-400',
    },
    {
      id: 'tr',
      posClass: 'top-1.5 right-1.5',
      label: t('capture.cornerDelete'),
      icon: Trash2,
      accent: 'border-white/25 text-white/90',
      activeBg: 'border-[#f04438] bg-[#f04438]/35 text-white',
      barColor: 'bg-[#f04438]',
    },
    {
      id: 'bl',
      posClass: 'bottom-1.5 left-1.5',
      label: isPlaying ? t('capture.stop') : t('capture.cornerPlay'),
      icon: isPlaying ? Square : Play,
      accent: 'border-white/25 text-white/90',
      activeBg: 'border-emerald-400 bg-emerald-500/30 text-white',
      barColor: 'bg-emerald-400',
    },
    {
      id: 'br',
      posClass: 'bottom-1.5 right-1.5',
      label: t('capture.cornerOnion'),
      icon: Layers,
      accent: 'border-white/25 text-white/90',
      activeBg: 'border-sky-400 bg-sky-500/30 text-white',
      barColor: 'bg-sky-400',
    },
  ];

  return (
    <div className="relative flex-1 w-full h-full stage-backdrop flex items-center justify-center overflow-hidden select-none">
      {/* Keep video element mounted & active (opacity-0) during playback when corner control is enabled */}
      <div
        className={`relative w-full h-full flex items-center justify-center ${
          isPlaying
            ? trigger.cornerControlEnabled
              ? 'opacity-0 pointer-events-none absolute inset-0'
              : 'hidden'
            : 'flex'
        }`}
      >
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className={`w-full h-full object-contain transition-opacity duration-200 ${
            cameraState === 'ready' ? 'opacity-100' : 'opacity-0'
          } ${isMirrored ? '-scale-x-100' : ''}`}
        />

        {cameraState === 'ready' && onion.enabled && !peekLastFrame && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden">
            {onionFrames.map(({ frame, layerOpacity, age }) => {
              const blendClass =
                onion.mode === 'difference' ? 'mix-blend-difference' : 'mix-blend-normal';
              const filterStyle =
                onion.mode === 'tint'
                  ? age === 0
                    ? 'sepia(1) hue-rotate(-35deg) saturate(3.2) contrast(1.05)'
                    : age === 1
                      ? 'sepia(1) hue-rotate(175deg) saturate(2.6)'
                      : 'grayscale(1) contrast(1.1)'
                  : undefined;

              return (
                <img
                  key={frame.id}
                  src={frame.dataUrl}
                  alt=""
                  aria-hidden="true"
                  className={`absolute w-full h-full object-contain ${blendClass} ${
                    isMirrored ? '-scale-x-100' : ''
                  }`}
                  style={{
                    opacity: onion.mode === 'difference' ? Math.max(0.65, layerOpacity) : layerOpacity,
                    filter: filterStyle,
                  }}
                />
              );
            })}
          </div>
        )}

        {peekLastFrame && lastFrame && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/80">
            <img
              src={lastFrame.dataUrl}
              alt={t('capture.previousFrame')}
              className={`w-full h-full object-contain ${isMirrored ? '-scale-x-100' : ''}`}
            />
            <span className="absolute top-2.5 left-2.5 text-xs font-medium tracking-wide text-white/90 bg-black/65 backdrop-blur-md px-2.5 py-1 rounded-md">
              {t('capture.previousFrame')}
            </span>
          </div>
        )}

        {cameraState === 'ready' && showGrid && (
          <div className="pointer-events-none absolute inset-0">
            <div className="absolute inset-y-0 left-1/3 w-px bg-white/18" />
            <div className="absolute inset-y-0 left-2/3 w-px bg-white/18" />
            <div className="absolute inset-x-0 top-1/3 h-px bg-white/18" />
            <div className="absolute inset-x-0 top-2/3 h-px bg-white/18" />
          </div>
        )}

        {cameraState === 'ready' &&
          triggerArmed &&
          trigger.mode === 'motion-settle' &&
          trigger.centerZoneOnly && (
            <div className="pointer-events-none absolute inset-[18%] border-2 border-dashed border-amber-400/70 rounded-lg" />
          )}

        {cameraState === 'starting' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 text-center px-4">
            <div className="w-10 h-10 rounded-full border-2 border-white/15 border-t-[#f04438] animate-spin" />
            <p className="text-sm text-[#9aa0aa]">{t('capture.startingCamera')}</p>
          </div>
        )}

        {cameraState === 'error' && (
          <div className="absolute inset-0 flex items-center justify-center p-4">
            <div className="max-w-sm w-full bg-[#191b1f]/95 border border-white/10 rounded-xl p-4 text-center space-y-3">
              {frames.length > 0 && lastFrame ? (
                <div className="relative mx-auto w-40 aspect-[4/3] rounded-lg overflow-hidden border border-white/10 bg-black">
                  <img
                    src={lastFrame.dataUrl}
                    alt={t('capture.previousFrame')}
                    className="w-full h-full object-cover"
                  />
                </div>
              ) : (
                <div className="mx-auto w-11 h-11 rounded-lg bg-white/5 flex items-center justify-center text-[#9aa0aa]">
                  <AlertCircle className="w-5 h-5" />
                </div>
              )}
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-[#f4f4f6]">{t('capture.cameraUnavailable')}</h2>
                <p className="text-xs text-[#9aa0aa] leading-relaxed">
                  {cameraErrorKey ? t(cameraErrorKey) : t('capture.cameraGenericError')}
                </p>
              </div>
              <div className="flex flex-col gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={startCamera}
                  className="min-h-[42px] w-full flex items-center justify-center gap-2 rounded-lg bg-[#f4f4f6] text-[#111214] font-semibold text-xs hover:bg-white active:scale-[0.98] transition"
                >
                  <RefreshCw className="w-4 h-4" />
                  {t('capture.retryCamera')}
                </button>
                <button
                  type="button"
                  onClick={onImportPhotos}
                  className="min-h-[42px] w-full flex items-center justify-center gap-2 rounded-lg bg-[#22252b] text-[#f4f4f6] border border-white/10 font-medium text-xs hover:bg-[#2a2e36] active:scale-[0.98] transition"
                >
                  <Upload className="w-4 h-4" />
                  {t('capture.importPhotos')}
                </button>
                {frames.length === 0 && (
                  <button
                    type="button"
                    onClick={onLoadSample}
                    className="min-h-[38px] w-full flex items-center justify-center gap-1.5 rounded-lg text-[#9aa0aa] hover:text-[#f4f4f6] font-medium text-xs transition"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {t('capture.loadSample')}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {cameraState === 'idle' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center px-4">
            <Camera className="w-9 h-9 text-[#9aa0aa]" />
            <button
              type="button"
              onClick={startCamera}
              className="min-h-[44px] px-5 rounded-lg bg-[#f04438] text-white font-semibold text-xs"
            >
              {t('capture.enableCamera')}
            </button>
          </div>
        )}
      </div>

      {isPlaying && (
        <button
          type="button"
          onClick={onStopPlaying}
          aria-label={t('capture.stop')}
          className="relative w-full h-full flex items-center justify-center p-1 cursor-pointer"
        >
          <canvas
            ref={playbackCanvasRef}
            className="max-w-full max-h-full rounded-sm shadow-2xl"
          />
          <span className="absolute bottom-2.5 left-1/2 -translate-x-1/2 text-[11px] font-medium text-white/90 bg-black/70 backdrop-blur-md px-3 py-1 rounded-md pointer-events-none whitespace-nowrap">
            {t('capture.previewTapToReturn')}
          </span>
        </button>
      )}

      {countdownValue !== null && !isPlaying && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
          <div className="relative w-28 h-28 flex items-center justify-center">
            <svg className="w-28 h-28 -rotate-90" viewBox="0 0 120 120">
              <circle
                cx="60"
                cy="60"
                r="52"
                fill="rgba(17,18,20,0.65)"
                stroke="rgba(255,255,255,0.2)"
                strokeWidth="6"
              />
              <circle
                cx="60"
                cy="60"
                r="52"
                fill="none"
                stroke="#f04438"
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringCircumference * (1 - countdownProgress)}
                className="transition-[stroke-dashoffset] duration-100 linear"
              />
            </svg>
            <span className="absolute font-mono tabular-nums text-3xl font-semibold text-white">
              {Math.ceil(countdownValue)}
            </span>
          </div>
        </div>
      )}

      {cameraState === 'ready' && trigger.cornerControlEnabled && (
        <div className="pointer-events-none absolute inset-0 z-10">
          {cornerDefs
            .filter((c) => !isPlaying || c.id === 'bl')
            .map((c) => {
              const Icon = c.icon;
              const prog = cornerProgress[c.id] ?? 0;
              const isTlWaiting = c.id === 'tl' && cornerSnapPending;
              const flashing = cornerFlash === c.id || isTlWaiting;
              const isCharging = prog > 0.04;
              return (
                <div
                  key={c.id}
                  className={`absolute ${c.posClass} w-[92px] sm:w-[108px] h-[64px] sm:h-[74px] rounded-lg border border-dashed backdrop-blur-[2px] flex flex-col items-center justify-center gap-1 overflow-hidden transition-colors duration-100 ${
                    isTlWaiting
                      ? 'border-amber-300 bg-amber-500/45 text-white animate-pulse'
                      : flashing || isCharging
                        ? c.activeBg
                        : `bg-black/32 ${c.accent}`
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="text-[10px] font-semibold tracking-wide leading-none text-center px-1">
                    {isTlWaiting ? t('capture.snapInHalf') : c.label}
                  </span>
                  <div className="absolute inset-x-1.5 bottom-1.5 h-1 rounded-full bg-white/15 overflow-hidden">
                    <div
                      className={`h-full transition-[width] duration-75 ${c.barColor}`}
                      style={{ width: `${flashing ? 100 : Math.round(prog * 100)}%` }}
                    />
                  </div>
                </div>
              );
            })}
        </div>
      )}

      {showFlash && (
        <div className="pointer-events-none absolute inset-0 bg-white animate-shutter-flash" />
      )}
    </div>
  );
});
