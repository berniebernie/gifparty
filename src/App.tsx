import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  SlidersHorizontal,
  Crop,
  Share,
  PartyPopper,
  Layers,
  Timer,
  Hand,
  SwitchCamera,
  Play,
  Square,
  Eye,
  Trash2,
  Lock,
  Unlock,
  Mic,
} from 'lucide-react';
import {
  DEFAULT_CAMERA_CONTROLS,
  DEFAULT_META,
  DEFAULT_ONION,
  DEFAULT_TRIGGER,
  type CameraControlStatus,
  type CornerActionId,
  type FrameTransform,
  type OnionSkinSettings,
  type PlaybackMode,
  type ProjectMeta,
  type RouteView,
  type StopMotionFrame,
  type StudioTab,
  type TriggerSettings,
} from './types/stopmotion';
import {
  clearProjectStorage,
  loadFrames,
  loadProjectMeta,
  saveFrames,
  saveProjectMeta,
} from './lib/storage';
import { generateSampleFrames, importImageFile, makeId } from './lib/imageUtils';
import { playCountdownBeep, playShutterSound, triggerHaptic } from './lib/sound';
import { useI18n } from './lib/i18n';
import { useSoundTrigger } from './lib/useSoundTrigger';
import { LanguageSwitcher } from './components/LanguageSwitcher';
import { CameraStage, type CameraStageHandle, type DetectorPhase } from './components/CameraStage';
import { FilmstripTimeline } from './components/FilmstripTimeline';
import { TimelineEditor } from './components/TimelineEditor';
import { CropEditor } from './components/CropEditor';
import { ExportView } from './components/ExportView';
import { CaptureSettingsSheet } from './components/CaptureSettingsSheet';
import { PartyWall } from './components/PartyWall';

function getInitialRoute(): RouteView {
  if (typeof window === 'undefined') return 'studio';
  return window.location.pathname.startsWith('/party') ? 'party' : 'studio';
}

export default function App() {
  const { t } = useI18n();
  const [route, setRoute] = useState<RouteView>(getInitialRoute);
  const [tab, setTab] = useState<StudioTab>('capture');

  const [frames, setFrames] = useState<StopMotionFrame[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [meta, setMeta] = useState<ProjectMeta>(DEFAULT_META);
  const [hydrated, setHydrated] = useState(false);

  const [undoStack, setUndoStack] = useState<StopMotionFrame[][]>([]);

  const [onion, setOnion] = useState<OnionSkinSettings>(DEFAULT_ONION);
  const [trigger, setTrigger] = useState<TriggerSettings>(DEFAULT_TRIGGER);
  const [showGrid, setShowGrid] = useState(false);
  const [peekLastFrame, setPeekLastFrame] = useState(false);
  const [sheetMode, setSheetMode] = useState<'onion' | 'trigger' | null>(null);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [triggerArmed, setTriggerArmed] = useState(false);
  const [countdownValue, setCountdownValue] = useState<number | null>(null);
  const [flashSeq, setFlashSeq] = useState(0);

  const [motionLevel, setMotionLevel] = useState(0);
  const [detectorPhase, setDetectorPhase] = useState<DetectorPhase>('idle');
  const [settleProgress, setSettleProgress] = useState(0);
  const [cameraControls, setCameraControls] = useState<CameraControlStatus>(
    DEFAULT_CAMERA_CONTROLS
  );
  const [confirmClear, setConfirmClear] = useState(false);
  const [partyCount, setPartyCount] = useState(0);
  const [cornerSnapPending, setCornerSnapPending] = useState(false);

  const cameraRef = useRef<CameraStageHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const insertAfterRef = useRef<number | null>(null);
  const countdownTimerRef = useRef<number | null>(null);
  const cornerSnapTimerRef = useRef<number | null>(null);
  const soundDelayTimerRef = useRef<number | null>(null);
  const cornerSnapPendingRef = useRef(false);
  const triggerRef = useRef(trigger);
  triggerRef.current = trigger;
  const defaultFpsRef = useRef(meta.defaultFps);
  defaultFpsRef.current = meta.defaultFps;
  const framesRef = useRef(frames);
  framesRef.current = frames;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  useEffect(() => {
    const onPop = () => setRoute(getInitialRoute());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((next: RouteView) => {
    setRoute(next);
    setIsPlaying(false);
    setTriggerArmed(false);
    const targetPath = next === 'party' ? '/party' : '/';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    Promise.all([loadFrames(), loadProjectMeta()])
      .then(([savedFrames, savedMeta]) => {
        if (!mounted) return;
        if (savedFrames && savedFrames.length > 0) {
          setFrames(savedFrames);
          setActiveIndex(savedFrames.length - 1);
        }
        if (savedMeta) {
          setMeta({ ...DEFAULT_META, ...savedMeta });
        }
      })
      .finally(() => {
        if (mounted) setHydrated(true);
      });

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (route !== 'studio') return;
    let mounted = true;
    fetch('/api/server-info')
      .then((r) => {
        if (!r.ok || !(r.headers.get('content-type') ?? '').includes('application/json')) return null;
        return r.json();
      })
      .then((d) => {
        if (mounted && d && typeof d.itemCount === 'number') setPartyCount(d.itemCount);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [route]);

  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setTimeout(() => {
      void saveFrames(frames);
    }, 280);
    return () => clearTimeout(timer);
  }, [frames, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setTimeout(() => {
      void saveProjectMeta(meta);
    }, 280);
    return () => clearTimeout(timer);
  }, [meta, hydrated]);

  const clearCornerSnapTimer = useCallback(() => {
    if (cornerSnapTimerRef.current !== null) {
      window.clearTimeout(cornerSnapTimerRef.current);
      cornerSnapTimerRef.current = null;
    }
    cornerSnapPendingRef.current = false;
    setCornerSnapPending(false);
  }, []);

  const clearSoundDelayTimer = useCallback(() => {
    if (soundDelayTimerRef.current !== null) {
      window.clearTimeout(soundDelayTimerRef.current);
      soundDelayTimerRef.current = null;
    }
  }, []);

  const clearCountdown = useCallback(() => {
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    clearCornerSnapTimer();
    clearSoundDelayTimer();
    setCountdownValue(null);
  }, [clearCornerSnapTimer, clearSoundDelayTimer]);

  useEffect(() => {
    return () => clearCountdown();
  }, [clearCountdown]);

  useEffect(() => {
    if (tab !== 'capture') {
      setTriggerArmed(false);
      clearCountdown();
      setIsPlaying(false);
    }
  }, [tab, clearCountdown]);

  useEffect(() => {
    if (isPlaying || !trigger.cornerControlEnabled) {
      clearCornerSnapTimer();
    }
  }, [isPlaying, trigger.cornerControlEnabled, clearCornerSnapTimer]);

  const pushUndo = useCallback((snapshot: StopMotionFrame[]) => {
    setUndoStack((prev) => [...prev.slice(-14), snapshot]);
  }, []);

  const performSnap = useCallback(() => {
    const captured = cameraRef.current?.captureNow();
    if (!captured) return false;

    const frameDuration = Math.max(40, Math.round(1000 / Math.max(1, defaultFpsRef.current)));
    const newFrame: StopMotionFrame = {
      id: makeId(),
      dataUrl: captured.dataUrl,
      width: captured.width,
      height: captured.height,
      durationMs: frameDuration,
      createdAt: Date.now(),
    };

    if (triggerRef.current.soundEnabled) playShutterSound();
    triggerHaptic(16);
    setFlashSeq((n) => n + 1);
    setFrames((prev) => {
      const next = [...prev, newFrame];
      setActiveIndex(next.length - 1);
      return next;
    });
    return true;
  }, []);

  const startCountdown = useCallback(
    (seconds: number, onComplete: () => void) => {
      clearCountdown();
      const startedAt = performance.now();
      let lastBeepSec = Math.ceil(seconds);
      setCountdownValue(seconds);

      countdownTimerRef.current = window.setInterval(() => {
        const elapsed = (performance.now() - startedAt) / 1000;
        const remaining = Math.max(0, seconds - elapsed);
        setCountdownValue(remaining);

        const ceilRem = Math.ceil(remaining);
        if (ceilRem < lastBeepSec && ceilRem > 0) {
          lastBeepSec = ceilRem;
          if (triggerRef.current.soundEnabled) playCountdownBeep(false);
        }

        if (remaining <= 0.02) {
          clearCountdown();
          onComplete();
        }
      }, 60);
    },
    [clearCountdown]
  );

  useEffect(() => {
    if (!triggerArmed || trigger.mode !== 'repeat' || isPlaying) {
      if (trigger.mode === 'repeat') clearCountdown();
      return;
    }

    let cancelled = false;
    const scheduleNext = () => {
      if (cancelled) return;
      startCountdown(trigger.timerSeconds, () => {
        if (cancelled) return;
        performSnap();
        scheduleNext();
      });
    };

    scheduleNext();

    return () => {
      cancelled = true;
      clearCountdown();
    };
  }, [triggerArmed, trigger.mode, trigger.timerSeconds, isPlaying, startCountdown, performSnap, clearCountdown]);

  const handleSoundTriggerFired = useCallback(() => {
    const delay = triggerRef.current.soundDelaySeconds;
    if (delay >= 0.6) {
      startCountdown(delay, () => {
        performSnap();
      });
    } else if (delay > 0.05) {
      if (triggerRef.current.soundEnabled) playCountdownBeep(false);
      clearSoundDelayTimer();
      soundDelayTimerRef.current = window.setTimeout(() => {
        soundDelayTimerRef.current = null;
        performSnap();
      }, Math.round(delay * 1000));
    } else {
      performSnap();
    }
  }, [startCountdown, performSnap, clearSoundDelayTimer]);

  const soundTrigger = useSoundTrigger({
    active: route === 'studio' && tab === 'capture' && trigger.mode === 'sound' && !isPlaying,
    armed: triggerArmed,
    threshold: trigger.soundThreshold,
    cooldownSeconds: trigger.cooldownSeconds,
    onTrigger: handleSoundTriggerFired,
  });
  const bumpMicCooldown = soundTrigger.bumpCooldown;
  const resumeMicAudio = soundTrigger.resumeAudio;

  useEffect(() => {
    if (flashSeq === 0 || trigger.mode !== 'sound') return;
    // Keep mic in cooldown after every snap so the shutter click never re-triggers
    bumpMicCooldown(Math.max(950, trigger.cooldownSeconds * 1000));
  }, [flashSeq, trigger.mode, trigger.cooldownSeconds, bumpMicCooldown]);

  const handleShutterPress = useCallback(() => {
    setIsPlaying(false);

    if (trigger.mode === 'manual') {
      performSnap();
      return;
    }

    if (trigger.mode === 'timer') {
      if (countdownValue !== null) {
        clearCountdown();
      } else {
        startCountdown(trigger.timerSeconds, () => {
          performSnap();
        });
      }
      return;
    }

    if (trigger.mode === 'sound') {
      resumeMicAudio();
    }

    setTriggerArmed((armed) => {
      const next = !armed;
      if (!next) clearCountdown();
      triggerHaptic(18);
      return next;
    });
  }, [
    trigger.mode,
    trigger.timerSeconds,
    countdownValue,
    performSnap,
    startCountdown,
    clearCountdown,
    resumeMicAudio,
  ]);

  const handleFlipCamera = useCallback(() => {
    setSelectedDeviceId(null);
    setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'));
  }, []);

  const handleOpenImport = useCallback((afterIndex: number | null = null) => {
    insertAfterRef.current = afterIndex;
    fileInputRef.current?.click();
  }, []);

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files ?? []).filter((f) => f.type.startsWith('image/'));
    e.target.value = '';
    if (fileList.length === 0) return;

    const frameDur = Math.max(40, Math.round(1000 / Math.max(1, meta.defaultFps)));
    const imported: StopMotionFrame[] = [];
    for (const file of fileList) {
      const fr = await importImageFile(file, 1080);
      if (fr) {
        imported.push({ ...fr, durationMs: frameDur });
      }
    }
    if (imported.length === 0) return;

    setFrames((prev) => {
      pushUndo(prev);
      const after = insertAfterRef.current;
      if (after === null || after < -1 || after >= prev.length) {
        const next = [...prev, ...imported];
        setActiveIndex(next.length - 1);
        return next;
      }
      const next = [...prev.slice(0, after + 1), ...imported, ...prev.slice(after + 1)];
      setActiveIndex(after + imported.length);
      return next;
    });
  };

  const handleLoadSample = useCallback(() => {
    const sample = generateSampleFrames(110);
    setFrames((prev) => {
      if (prev.length > 0) pushUndo(prev);
      return sample;
    });
    setActiveIndex(sample.length - 1);
    setMeta((m) => ({ ...m, title: m.title || 'Clay Bounce', defaultFps: 9 }));
  }, [pushUndo]);

  const handleSetFrameDuration = useCallback((idx: number, ms: number) => {
    const clamped = Math.max(30, Math.min(10000, Math.round(ms)));
    setFrames((prev) => prev.map((f, i) => (i === idx ? { ...f, durationMs: clamped } : f)));
  }, []);

  const handleSetAllFps = useCallback((fps: number) => {
    const clampedFps = Math.max(1, Math.min(24, Math.round(fps)));
    const ms = Math.max(40, Math.round(1000 / clampedFps));
    setMeta((m) => ({ ...m, defaultFps: clampedFps }));
    setFrames((prev) => prev.map((f) => ({ ...f, durationMs: ms })));
  }, []);

  const handleScaleTotalDuration = useCallback((targetTotalMs: number) => {
    setFrames((prev) => {
      if (prev.length === 0) return prev;
      const currentTotal = prev.reduce((s, f) => s + f.durationMs, 0);
      if (currentTotal <= 0) {
        const each = Math.max(40, Math.round(targetTotalMs / prev.length));
        return prev.map((f) => ({ ...f, durationMs: each }));
      }
      const ratio = targetTotalMs / currentTotal;
      return prev.map((f) => ({
        ...f,
        durationMs: Math.max(40, Math.min(10000, Math.round(f.durationMs * ratio))),
      }));
    });
  }, []);

  const handleMoveFrame = useCallback(
    (fromIdx: number, toIdx: number) => {
      setFrames((prev) => {
        if (toIdx < 0 || toIdx >= prev.length || fromIdx === toIdx) return prev;
        pushUndo(prev);
        const next = [...prev];
        const [moved] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, moved);
        return next;
      });
      setActiveIndex(toIdx);
    },
    [pushUndo]
  );

  const handleDuplicateFrame = useCallback(
    (idx: number) => {
      setFrames((prev) => {
        const target = prev[idx];
        if (!target) return prev;
        pushUndo(prev);
        const clone: StopMotionFrame = { ...target, id: makeId(), createdAt: Date.now() };
        const next = [...prev.slice(0, idx + 1), clone, ...prev.slice(idx + 1)];
        setActiveIndex(idx + 1);
        return next;
      });
    },
    [pushUndo]
  );

  const handleDeleteFrame = useCallback(
    (idx: number) => {
      setFrames((prev) => {
        if (prev.length === 0) return prev;
        pushUndo(prev);
        const next = prev.filter((_, i) => i !== idx);
        setActiveIndex(Math.max(0, Math.min(next.length - 1, idx)));
        return next;
      });
    },
    [pushUndo]
  );

  const handleReverseFrames = useCallback(() => {
    setFrames((prev) => {
      if (prev.length < 2) return prev;
      pushUndo(prev);
      return [...prev].reverse();
    });
  }, [pushUndo]);

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setFrames(last);
      setActiveIndex((idx) => Math.max(0, Math.min(last.length - 1, idx)));
      return prev.slice(0, -1);
    });
  }, []);

  const handleClearProject = useCallback(async () => {
    pushUndo(frames);
    setFrames([]);
    setActiveIndex(0);
    setMeta(DEFAULT_META);
    setConfirmClear(false);
    setIsPlaying(false);
    setTriggerArmed(false);
    await clearProjectStorage();
  }, [frames, pushUndo]);

  const handleMotionTelemetry = useCallback((level: number, phase: DetectorPhase, progress: number) => {
    setMotionLevel(level);
    setDetectorPhase(phase);
    setSettleProgress(progress);
  }, []);

  const handleCornerAction = useCallback(
    (action: CornerActionId) => {
      if (action === 'tl') {
        if (isPlayingRef.current || cornerSnapPendingRef.current) return;
        cornerSnapPendingRef.current = true;
        setCornerSnapPending(true);
        triggerHaptic(14);
        if (triggerRef.current.soundEnabled) playCountdownBeep(false);
        cornerSnapTimerRef.current = window.setTimeout(() => {
          cornerSnapTimerRef.current = null;
          cornerSnapPendingRef.current = false;
          setCornerSnapPending(false);
          if (!isPlayingRef.current) {
            performSnap();
          }
        }, 500);
        return;
      }
      if (action === 'tr') {
        if (!isPlayingRef.current && framesRef.current.length > 0) {
          const lastIdx = framesRef.current.length - 1;
          handleDeleteFrame(lastIdx);
          triggerHaptic(24);
          if (triggerRef.current.soundEnabled) playCountdownBeep(false);
        }
        return;
      }
      if (action === 'bl') {
        if (framesRef.current.length === 0) return;
        setTriggerArmed(false);
        clearCountdown();
        setIsPlaying((p) => !p);
        triggerHaptic(18);
        return;
      }
      if (action === 'br') {
        if (!isPlayingRef.current) {
          setOnion((prev) => ({ ...prev, enabled: !prev.enabled }));
          triggerHaptic(14);
        }
      }
    },
    [performSnap, handleDeleteFrame, clearCountdown]
  );

  const handleToggleFocusLock = useCallback(() => {
    void cameraRef.current?.toggleFocusLock();
  }, []);

  const handleToggleExposureLock = useCallback(() => {
    void cameraRef.current?.toggleExposureLock();
  }, []);

  const handleChangeExposureComp = useCallback((val: number) => {
    void cameraRef.current?.setExposureCompensation(val);
  }, []);

  useEffect(() => {
    if (route !== 'studio') return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (tab === 'capture' && e.code === 'Space') {
        e.preventDefault();
        handleShutterPress();
      } else if (e.code === 'ArrowLeft' && frames.length > 0) {
        setActiveIndex((i) => Math.max(0, i - 1));
      } else if (e.code === 'ArrowRight' && frames.length > 0) {
        setActiveIndex((i) => Math.min(frames.length - 1, i + 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [route, tab, frames.length, handleShutterPress]);

  if (route === 'party') {
    return <PartyWall onBackToStudio={() => navigate('studio')} />;
  }

  const TriggerIcon =
    trigger.mode === 'sound'
      ? Mic
      : trigger.mode === 'motion-settle' || (trigger.mode === 'manual' && trigger.cornerControlEnabled)
        ? Hand
        : Timer;

  const triggerStatusLabel = (() => {
    if (!triggerArmed) return '';
    if (trigger.mode === 'repeat') return t('capture.everySec', { sec: trigger.timerSeconds });
    if (trigger.mode === 'sound') {
      if (soundTrigger.status === 'error') return t('settings.micError');
      if (soundTrigger.status === 'cooldown') return t('capture.snapped');
      return t('capture.listening');
    }
    if (detectorPhase === 'moving') return t('capture.moving');
    if (detectorPhase === 'settling') return t('capture.holdStill');
    if (detectorPhase === 'cooldown') return t('capture.snapped');
    return trigger.mode === 'motion-settle' ? t('capture.watching') : t('capture.armed');
  })();

  const isArmedVisual = triggerArmed || countdownValue !== null;
  const isTriggerHighlighted = trigger.mode !== 'manual' || trigger.cornerControlEnabled;

  const navTabs: { id: StudioTab; labelKey: string; icon: typeof Camera }[] = [
    { id: 'capture', labelKey: 'nav.camera', icon: Camera },
    { id: 'timeline', labelKey: 'nav.timeline', icon: SlidersHorizontal },
    { id: 'crop', labelKey: 'nav.crop', icon: Crop },
    { id: 'export', labelKey: 'nav.export', icon: Share },
  ];

  const triggerButtonLabel =
    trigger.mode === 'manual'
      ? trigger.cornerControlEnabled
        ? t('capture.corners')
        : t('capture.timer')
      : trigger.mode === 'timer'
        ? `${trigger.timerSeconds}s`
        : trigger.mode === 'repeat'
          ? t('capture.auto')
          : trigger.mode === 'sound'
            ? t('capture.sound')
            : t('capture.detect');

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-[#111214] text-[#f4f4f6] overflow-hidden">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handleFilesSelected}
        className="hidden"
      />

      {/* Slimmer Top Bar (more image area) */}
      <header className="h-[46px] shrink-0 px-2.5 sm:px-3 pt-safe flex items-center justify-between gap-2 border-b border-white/8 bg-[#191b1f]/95 backdrop-blur-md z-30">
        <span className="text-[15px] font-bold tracking-tight text-[#f4f4f6] whitespace-nowrap shrink-0">
          {t('app.brand')}
        </span>

        <nav
          aria-label="Studio workspace"
          className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#111214] border border-white/8 overflow-x-auto"
        >
          {navTabs.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`min-h-[34px] px-2.5 sm:px-3 rounded-md text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition ${
                  active
                    ? 'bg-[#2a2e36] text-[#f4f4f6] shadow-sm'
                    : 'text-[#9aa0aa] hover:text-[#f4f4f6]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t(item.labelKey)}</span>
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-1.5 shrink-0">
          <LanguageSwitcher />
          <button
            type="button"
            onClick={() => navigate('party')}
            className="min-h-[36px] px-2.5 sm:px-3 rounded-md bg-[#f04438]/14 hover:bg-[#f04438]/24 border border-[#f04438]/30 text-[#ff8b80] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition"
          >
            <PartyPopper className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t('nav.party')}</span>
            {partyCount > 0 && (
              <span className="font-mono tabular-nums text-[11px] opacity-85">{partyCount}</span>
            )}
          </button>
        </div>
      </header>

      {tab === 'capture' && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex-1 min-h-0 flex flex-col landscape:flex-row lg:flex-row overflow-hidden relative">
            <div className="relative flex-1 min-h-0 min-w-0 flex flex-col">
              <CameraStage
                ref={cameraRef}
                frames={frames}
                activeFrameIndex={activeIndex}
                transform={meta.transform}
                playbackMode={meta.playbackMode}
                isPlaying={isPlaying}
                onStopPlaying={() => setIsPlaying(false)}
                onion={onion}
                peekLastFrame={peekLastFrame}
                showGrid={showGrid}
                facingMode={facingMode}
                selectedDeviceId={selectedDeviceId}
                onDevicesChange={setDevices}
                trigger={trigger}
                triggerArmed={triggerArmed}
                countdownValue={countdownValue}
                countdownTotal={trigger.timerSeconds}
                flashSeq={flashSeq}
                onAutoCapture={performSnap}
                onImportPhotos={() => handleOpenImport(null)}
                onLoadSample={handleLoadSample}
                onMotionTelemetry={handleMotionTelemetry}
                onPlaybackIndexChange={setActiveIndex}
                onCornerAction={handleCornerAction}
                onCameraControlsChange={setCameraControls}
                cornerSnapPending={cornerSnapPending}
              />

              {triggerArmed && !isPlaying && (
                <div
                  className={`absolute left-1/2 -translate-x-1/2 z-20 flex items-center gap-2.5 px-3 py-1.5 rounded-lg bg-[#111214]/85 backdrop-blur-md border border-amber-400/40 text-xs text-amber-200 whitespace-nowrap ${
                    trigger.cornerControlEnabled ? 'top-12' : 'top-2'
                  }`}
                >
                  {trigger.mode === 'sound' && <Mic className="w-3.5 h-3.5 shrink-0" />}
                  <span className="font-semibold">{triggerStatusLabel}</span>
                  {trigger.mode === 'motion-settle' && (
                    <div className="w-16 h-1.5 rounded-full bg-white/15 overflow-hidden">
                      <div
                        className="h-full bg-amber-400 transition-[width] duration-100"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round(
                              (detectorPhase === 'settling' ? settleProgress : motionLevel * 2.5) * 100
                            )
                          )}%`,
                        }}
                      />
                    </div>
                  )}
                  {trigger.mode === 'sound' && soundTrigger.status !== 'error' && (
                    <div className="relative w-16 h-1.5 rounded-full bg-white/15 overflow-hidden">
                      <div
                        className={`h-full transition-[width] duration-75 ${
                          soundTrigger.level >= trigger.soundThreshold
                            ? 'bg-amber-400'
                            : 'bg-white/75'
                        }`}
                        style={{
                          width: `${Math.min(100, Math.round(soundTrigger.level * 100))}%`,
                        }}
                      />
                      <div
                        className="absolute inset-y-0 w-0.5 bg-[#f04438]"
                        style={{
                          left: `${Math.min(98, Math.round(trigger.soundThreshold * 100))}%`,
                        }}
                      />
                    </div>
                  )}
                </div>
              )}

              {!isPlaying &&
                (frames.length > 0 ||
                  cameraControls.focusSupported ||
                  cameraControls.exposureSupported) && (
                  <div
                    className={`absolute top-2 z-20 flex items-center gap-1 flex-wrap justify-center ${
                      trigger.cornerControlEnabled
                        ? 'left-1/2 -translate-x-1/2 max-w-[calc(100%-216px)]'
                        : 'left-2'
                    }`}
                  >
                    {frames.length > 0 &&
                      (confirmClear ? (
                        <div className="flex items-center gap-1 bg-[#111214]/90 backdrop-blur-md border border-white/12 rounded-md p-0.5">
                          <button
                            type="button"
                            onClick={handleClearProject}
                            className="min-h-[32px] px-2.5 rounded bg-[#f04438] text-white text-xs font-semibold"
                          >
                            {t('capture.clearAll')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmClear(false)}
                            className="min-h-[32px] px-2 rounded text-xs text-[#9aa0aa] hover:text-white"
                          >
                            {t('capture.cancel')}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmClear(true)}
                          aria-label={t('capture.new')}
                          className="min-h-[34px] px-2 rounded-md bg-[#111214]/65 backdrop-blur-md border border-white/10 text-[11px] text-white/85 hover:text-white flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">{t('capture.new')}</span>
                        </button>
                      ))}

                    {cameraControls.focusSupported && (
                      <button
                        type="button"
                        onClick={handleToggleFocusLock}
                        aria-label={t('settings.lockFocus')}
                        className={`min-h-[34px] px-2 rounded-md backdrop-blur-md border text-[11px] font-semibold flex items-center gap-1 transition ${
                          cameraControls.focusLocked
                            ? 'bg-amber-400 text-[#111214] border-amber-300'
                            : 'bg-[#111214]/65 text-white/85 border-white/10 hover:text-white'
                        }`}
                      >
                        {cameraControls.focusLocked ? (
                          <Lock className="w-3 h-3" />
                        ) : (
                          <Unlock className="w-3 h-3" />
                        )}
                        <span>{t('capture.focusLock')}</span>
                      </button>
                    )}

                    {cameraControls.exposureSupported && (
                      <button
                        type="button"
                        onClick={handleToggleExposureLock}
                        aria-label={t('settings.lockExposure')}
                        className={`min-h-[34px] px-2 rounded-md backdrop-blur-md border text-[11px] font-semibold flex items-center gap-1 transition ${
                          cameraControls.exposureLocked
                            ? 'bg-amber-400 text-[#111214] border-amber-300'
                            : 'bg-[#111214]/65 text-white/85 border-white/10 hover:text-white'
                        }`}
                      >
                        {cameraControls.exposureLocked ? (
                          <Lock className="w-3 h-3" />
                        ) : (
                          <Unlock className="w-3 h-3" />
                        )}
                        <span>{t('capture.exposureLock')}</span>
                      </button>
                    )}

                    {trigger.cornerControlEnabled && frames.length > 0 && (
                      <button
                        type="button"
                        onPointerDown={() => setPeekLastFrame(true)}
                        onPointerUp={() => setPeekLastFrame(false)}
                        onPointerLeave={() => setPeekLastFrame(false)}
                        onPointerCancel={() => setPeekLastFrame(false)}
                        aria-label={t('capture.peek')}
                        className="min-h-[34px] px-2 rounded-md bg-[#111214]/65 backdrop-blur-md border border-white/10 text-[11px] text-white/85 hover:text-white flex items-center gap-1 select-none active:bg-[#f4f4f6] active:text-[#111214]"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">{t('capture.peek')}</span>
                      </button>
                    )}
                  </div>
                )}

              {frames.length > 0 && !isPlaying && !trigger.cornerControlEnabled && (
                <button
                  type="button"
                  onPointerDown={() => setPeekLastFrame(true)}
                  onPointerUp={() => setPeekLastFrame(false)}
                  onPointerLeave={() => setPeekLastFrame(false)}
                  onPointerCancel={() => setPeekLastFrame(false)}
                  aria-label={t('capture.peek')}
                  className="absolute top-2 right-2 z-20 min-h-[34px] px-2.5 rounded-md bg-[#111214]/65 backdrop-blur-md border border-white/10 text-[11px] text-white/85 hover:text-white flex items-center gap-1 select-none active:bg-[#f4f4f6] active:text-[#111214]"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{t('capture.peek')}</span>
                </button>
              )}
            </div>

            {/* Compact Landscape Right-Hand Rail */}
            <aside className="hidden landscape:flex lg:flex flex-col items-center justify-between w-[84px] shrink-0 bg-[#191b1f] border-l border-white/8 py-2.5 pr-safe select-none">
              <div className="flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={handleFlipCamera}
                  aria-label={t('capture.flip')}
                  className="min-h-[44px] min-w-[44px] rounded-lg bg-[#22252b] hover:bg-[#2c3038] text-[#f4f4f6] flex items-center justify-center active:scale-95 transition"
                >
                  <SwitchCamera className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setSheetMode('onion')}
                  aria-label={t('capture.onion')}
                  className={`min-h-[44px] min-w-[52px] px-1 rounded-lg flex flex-col items-center justify-center gap-0.5 active:scale-95 transition ${
                    onion.enabled
                      ? 'bg-[#f4f4f6] text-[#111214]'
                      : 'bg-[#22252b] text-[#9aa0aa] hover:text-white'
                  }`}
                >
                  <Layers className="w-4 h-4" />
                  <span className="text-[9px] font-semibold leading-none truncate max-w-full">
                    {t('capture.onion')}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setSheetMode('trigger')}
                  aria-label={t('capture.timer')}
                  className={`min-h-[44px] min-w-[52px] px-1 rounded-lg flex flex-col items-center justify-center gap-0.5 active:scale-95 transition ${
                    isTriggerHighlighted
                      ? 'bg-amber-400 text-[#111214]'
                      : 'bg-[#22252b] text-[#9aa0aa] hover:text-white'
                  }`}
                >
                  <TriggerIcon className="w-4 h-4" />
                  <span className="text-[9px] font-semibold leading-none truncate max-w-full">
                    {triggerButtonLabel}
                  </span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleShutterPress}
                aria-label={isArmedVisual ? t('capture.stop') : t('nav.camera')}
                className={`relative w-[64px] h-[64px] rounded-full border-[3px] flex items-center justify-center active:scale-92 transition ${
                  isArmedVisual
                    ? 'border-amber-400'
                    : trigger.mode !== 'manual'
                      ? 'border-amber-400/80'
                      : 'border-white/90'
                }`}
              >
                <span
                  className={`flex items-center justify-center transition-all duration-150 ${
                    isArmedVisual
                      ? 'w-6 h-6 rounded-sm bg-amber-400'
                      : trigger.mode !== 'manual'
                        ? 'w-[50px] h-[50px] rounded-full bg-amber-400 text-[#111214] hover:bg-amber-300'
                        : 'w-[50px] h-[50px] rounded-full bg-[#f04438] hover:bg-[#f95a4e]'
                  }`}
                >
                  {!isArmedVisual && trigger.mode !== 'manual' && (
                    <TriggerIcon className="w-5 h-5" />
                  )}
                </span>
              </button>

              <button
                type="button"
                disabled={frames.length === 0}
                onClick={() => {
                  setTriggerArmed(false);
                  clearCountdown();
                  setIsPlaying((p) => !p);
                }}
                aria-label={isPlaying ? t('capture.stop') : t('capture.play')}
                className={`min-h-[46px] min-w-[52px] rounded-lg flex flex-col items-center justify-center gap-0.5 disabled:opacity-30 active:scale-95 transition ${
                  isPlaying
                    ? 'bg-[#f04438] text-white'
                    : 'bg-[#22252b] text-[#f4f4f6] hover:bg-[#2c3038]'
                }`}
              >
                {isPlaying ? <Square className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
                <span className="text-[9px] font-semibold leading-none">
                  {isPlaying ? t('capture.stop') : t('capture.play')}
                </span>
              </button>
            </aside>
          </div>

          <FilmstripTimeline
            frames={frames}
            activeIndex={activeIndex}
            onSelect={(idx) => {
              setIsPlaying(false);
              setActiveIndex(idx);
            }}
            onDuplicate={handleDuplicateFrame}
            onDelete={handleDeleteFrame}
            onImport={() => handleOpenImport(null)}
          />

          {/* Compact Portrait Bottom Deck */}
          <div className="landscape:hidden lg:hidden shrink-0 bg-[#191b1f] border-t border-white/8 px-2 py-2 pb-safe flex items-center justify-around gap-1.5 select-none">
            <button
              type="button"
              onClick={() => setSheetMode('onion')}
              aria-label={t('capture.onion')}
              className={`min-h-[46px] min-w-[50px] px-1 rounded-lg flex flex-col items-center justify-center gap-0.5 active:scale-95 transition ${
                onion.enabled ? 'bg-[#f4f4f6] text-[#111214]' : 'bg-[#22252b] text-[#9aa0aa]'
              }`}
            >
              <Layers className="w-4 h-4" />
              <span className="text-[9px] font-semibold truncate max-w-[52px]">{t('capture.onion')}</span>
            </button>

            <button
              type="button"
              onClick={() => setSheetMode('trigger')}
              aria-label={t('capture.timer')}
              className={`min-h-[46px] min-w-[50px] px-1 rounded-lg flex flex-col items-center justify-center gap-0.5 active:scale-95 transition ${
                isTriggerHighlighted ? 'bg-amber-400 text-[#111214]' : 'bg-[#22252b] text-[#9aa0aa]'
              }`}
            >
              <TriggerIcon className="w-4 h-4" />
              <span className="text-[9px] font-semibold truncate max-w-[52px]">{triggerButtonLabel}</span>
            </button>

            <button
              type="button"
              onClick={handleShutterPress}
              aria-label={isArmedVisual ? t('capture.stop') : t('nav.camera')}
              className={`relative w-[64px] h-[64px] rounded-full border-[3px] flex items-center justify-center active:scale-92 transition shrink-0 ${
                isArmedVisual
                  ? 'border-amber-400'
                  : trigger.mode !== 'manual'
                    ? 'border-amber-400/80'
                    : 'border-white/90'
              }`}
            >
              <span
                className={`flex items-center justify-center transition-all duration-150 ${
                  isArmedVisual
                    ? 'w-6 h-6 rounded-sm bg-amber-400'
                    : trigger.mode !== 'manual'
                      ? 'w-[50px] h-[50px] rounded-full bg-amber-400 text-[#111214]'
                      : 'w-[50px] h-[50px] rounded-full bg-[#f04438]'
                }`}
              >
                {!isArmedVisual && trigger.mode !== 'manual' && (
                  <TriggerIcon className="w-5 h-5" />
                )}
              </span>
            </button>

            <button
              type="button"
              onClick={handleFlipCamera}
              aria-label={t('capture.flip')}
              className="min-h-[46px] min-w-[50px] px-1 rounded-lg bg-[#22252b] text-[#f4f4f6] flex flex-col items-center justify-center gap-0.5 active:scale-95 transition"
            >
              <SwitchCamera className="w-4 h-4" />
              <span className="text-[9px] font-semibold truncate max-w-[52px]">{t('capture.flip')}</span>
            </button>

            <button
              type="button"
              disabled={frames.length === 0}
              onClick={() => {
                setTriggerArmed(false);
                clearCountdown();
                setIsPlaying((p) => !p);
              }}
              aria-label={isPlaying ? t('capture.stop') : t('capture.play')}
              className={`min-h-[46px] min-w-[50px] px-1 rounded-lg flex flex-col items-center justify-center gap-0.5 disabled:opacity-30 active:scale-95 transition ${
                isPlaying ? 'bg-[#f04438] text-white' : 'bg-[#22252b] text-[#f4f4f6]'
              }`}
            >
              {isPlaying ? <Square className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
              <span className="text-[9px] font-semibold truncate max-w-[52px]">
                {isPlaying ? t('capture.stop') : t('capture.play')}
              </span>
            </button>
          </div>
        </div>
      )}

      {tab === 'timeline' && (
        <TimelineEditor
          frames={frames}
          activeIndex={activeIndex}
          onSelect={setActiveIndex}
          defaultFps={meta.defaultFps}
          playbackMode={meta.playbackMode}
          transform={meta.transform}
          canUndo={undoStack.length > 0}
          onUndo={handleUndo}
          onSetFrameDuration={handleSetFrameDuration}
          onSetAllFps={handleSetAllFps}
          onScaleTotalDuration={handleScaleTotalDuration}
          onMoveFrame={handleMoveFrame}
          onDuplicateFrame={handleDuplicateFrame}
          onDeleteFrame={handleDeleteFrame}
          onReverseFrames={handleReverseFrames}
          onInsertPhotos={(after) => handleOpenImport(after)}
          onSetPlaybackMode={(m: PlaybackMode) => setMeta((prev) => ({ ...prev, playbackMode: m }))}
          onLoadSample={handleLoadSample}
        />
      )}

      {tab === 'crop' && (
        <CropEditor
          frames={frames}
          activeIndex={activeIndex}
          transform={meta.transform}
          onChangeTransform={(next: FrameTransform) => setMeta((prev) => ({ ...prev, transform: next }))}
          onDone={() => setTab('capture')}
        />
      )}

      {tab === 'export' && (
        <ExportView
          frames={frames}
          transform={meta.transform}
          playbackMode={meta.playbackMode}
          title={meta.title}
          creator={meta.creator}
          onChangeTitle={(title) => setMeta((prev) => ({ ...prev, title }))}
          onChangeCreator={(creator) => setMeta((prev) => ({ ...prev, creator }))}
          onChangePlaybackMode={(m) => setMeta((prev) => ({ ...prev, playbackMode: m }))}
          onOpenParty={() => navigate('party')}
          onGoCapture={() => setTab('capture')}
        />
      )}

      <CaptureSettingsSheet
        mode={sheetMode}
        onClose={() => setSheetMode(null)}
        onion={onion}
        onChangeOnion={setOnion}
        trigger={trigger}
        onChangeTrigger={(next) => {
          setTrigger(next);
          setTriggerArmed(false);
          clearCountdown();
          if (next.mode === 'sound') {
            resumeMicAudio();
          }
        }}
        showGrid={showGrid}
        onToggleGrid={() => setShowGrid((g) => !g)}
        devices={devices}
        selectedDeviceId={selectedDeviceId}
        onSelectDevice={setSelectedDeviceId}
        motionLevel={motionLevel}
        detectorPhase={detectorPhase}
        cameraControls={cameraControls}
        onToggleFocusLock={handleToggleFocusLock}
        onToggleExposureLock={handleToggleExposureLock}
        onChangeExposureComp={handleChangeExposureComp}
        micLevel={soundTrigger.level}
        micStatus={soundTrigger.status}
        micErrorKey={soundTrigger.errorKey}
        onRetryMic={soundTrigger.retry}
      />
    </div>
  );
}
