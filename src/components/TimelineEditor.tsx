import { useEffect, useRef, useState } from 'react';
import {
  Play,
  Square,
  ChevronLeft,
  ChevronRight,
  Copy,
  Trash2,
  ArrowLeft,
  ArrowRight,
  Upload,
  Repeat,
  ArrowLeftRight,
  Undo2,
  Minus,
  Plus,
  RotateCcw,
} from 'lucide-react';
import type { FrameTransform, PlaybackMode, StopMotionFrame } from '../types/stopmotion';
import {
  expandPlaybackFrames,
  formatDuration,
  getOutputDimensions,
  loadImage,
  renderTransformedFrameToCanvas,
} from '../lib/imageUtils';
import { useI18n } from '../lib/i18n';

interface TimelineEditorProps {
  frames: StopMotionFrame[];
  activeIndex: number;
  onSelect: (index: number) => void;
  defaultFps: number;
  playbackMode: PlaybackMode;
  transform: FrameTransform;
  canUndo: boolean;
  onUndo: () => void;
  onSetFrameDuration: (index: number, ms: number) => void;
  onSetAllFps: (fps: number) => void;
  onScaleTotalDuration: (totalMs: number) => void;
  onMoveFrame: (fromIndex: number, toIndex: number) => void;
  onDuplicateFrame: (index: number) => void;
  onDeleteFrame: (index: number) => void;
  onReverseFrames: () => void;
  onInsertPhotos: (afterIndex: number) => void;
  onSetPlaybackMode: (mode: PlaybackMode) => void;
  onLoadSample: () => void;
}

export function TimelineEditor({
  frames,
  activeIndex,
  onSelect,
  defaultFps,
  playbackMode,
  transform,
  canUndo,
  onUndo,
  onSetFrameDuration,
  onSetAllFps,
  onScaleTotalDuration,
  onMoveFrame,
  onDuplicateFrame,
  onDeleteFrame,
  onReverseFrames,
  onInsertPhotos,
  onSetPlaybackMode,
  onLoadSample,
}: TimelineEditorProps) {
  const { t } = useI18n();
  const [isPlaying, setIsPlaying] = useState(false);
  const [customTotalSec, setCustomTotalSec] = useState('');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeCardRef = useRef<HTMLButtonElement | null>(null);

  const safeIndex = Math.max(0, Math.min(frames.length - 1, activeIndex));
  const activeFrame = frames[safeIndex] ?? null;
  const totalMs = frames.reduce((acc, f) => acc + f.durationMs, 0);
  const avgMs = frames.length > 0 ? totalMs / frames.length : 125;
  const effectiveFps = Math.max(1, Math.round(1000 / Math.max(20, avgMs)));

  useEffect(() => {
    if (isPlaying || !activeFrame || !canvasRef.current) return;
    let cancelled = false;
    loadImage(activeFrame.dataUrl)
      .then((img) => {
        if (cancelled || !canvasRef.current) return;
        const dims = getOutputDimensions(
          img.naturalWidth || img.width,
          img.naturalHeight || img.height,
          transform,
          960
        );
        renderTransformedFrameToCanvas(img, transform, canvasRef.current, dims.width, dims.height);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeFrame, isPlaying, transform]);

  useEffect(() => {
    if (!isPlaying || frames.length === 0 || !canvasRef.current) return;
    let cancelled = false;
    let timerId: number | null = null;
    const sequence = expandPlaybackFrames(frames, playbackMode);
    let idx = 0;
    const cache = new Map<string, HTMLImageElement>();

    const step = async () => {
      if (cancelled || !canvasRef.current) return;
      const frame = sequence[idx % sequence.length];
      try {
        let img = cache.get(frame.id);
        if (!img) {
          img = await loadImage(frame.dataUrl);
          cache.set(frame.id, img);
        }
        if (cancelled || !canvasRef.current) return;
        const dims = getOutputDimensions(
          img.naturalWidth || img.width,
          img.naturalHeight || img.height,
          transform,
          960
        );
        renderTransformedFrameToCanvas(img, transform, canvasRef.current, dims.width, dims.height);
      } catch {
        // skip
      }

      const orig = frames.findIndex((f) => f.id === frame.id);
      if (orig >= 0) onSelect(orig);

      idx = (idx + 1) % sequence.length;
      timerId = window.setTimeout(step, Math.max(30, frame.durationMs));
    };

    void step();
    return () => {
      cancelled = true;
      if (timerId !== null) clearTimeout(timerId);
    };
  }, [isPlaying, frames, playbackMode, transform, onSelect]);

  useEffect(() => {
    activeCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  }, [safeIndex]);

  if (frames.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3">
        <h2 className="text-base font-semibold text-[#f4f4f6]">{t('timeline.emptyTitle')}</h2>
        <p className="text-xs text-[#9aa0aa] max-w-sm">{t('timeline.emptyBody')}</p>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => onInsertPhotos(-1)}
            className="min-h-[42px] px-4 rounded-lg bg-[#f04438] text-white font-semibold text-xs flex items-center gap-1.5"
          >
            <Upload className="w-4 h-4" />
            {t('capture.importPhotos')}
          </button>
          <button
            type="button"
            onClick={onLoadSample}
            className="min-h-[42px] px-4 rounded-lg bg-[#22252b] text-[#f4f4f6] border border-white/10 font-medium text-xs"
          >
            {t('timeline.loadSample')}
          </button>
        </div>
      </div>
    );
  }

  const baseFrameMs = Math.round(1000 / Math.max(1, defaultFps));

  const applyCustomTotal = () => {
    const val = parseFloat(customTotalSec);
    if (!Number.isFinite(val) || val <= 0) return;
    onScaleTotalDuration(Math.max(200, Math.min(300000, Math.round(val * 1000))));
    setCustomTotalSec('');
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      <div className="flex-1 min-h-0 flex flex-col landscape:flex-row lg:flex-row overflow-hidden">
        {/* Live Preview Stage */}
        <div className="flex-1 min-h-[180px] stage-backdrop relative flex flex-col items-center justify-center p-1.5 overflow-hidden">
          <canvas
            ref={canvasRef}
            onClick={() => setIsPlaying((p) => !p)}
            className="max-w-full max-h-[calc(100%-48px)] rounded-sm shadow-2xl cursor-pointer"
          />

          <div className="mt-2 flex items-center gap-1 bg-[#191b1f]/95 border border-white/10 rounded-lg p-1">
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                onSelect(Math.max(0, safeIndex - 1));
              }}
              aria-label="Previous"
              className="min-h-[38px] min-w-[38px] rounded-md flex items-center justify-center text-[#f4f4f6] hover:bg-white/8 active:scale-95 transition"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setIsPlaying((p) => !p)}
              aria-label={isPlaying ? t('timeline.stop') : t('timeline.play')}
              className="min-h-[38px] px-4 rounded-md bg-[#f04438] hover:bg-[#f95a4e] text-white font-semibold text-xs flex items-center gap-1.5 active:scale-95 transition whitespace-nowrap"
            >
              {isPlaying ? <Square className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
              {isPlaying ? t('timeline.stop') : t('timeline.play')}
            </button>

            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                onSelect(Math.min(frames.length - 1, safeIndex + 1));
              }}
              aria-label="Next"
              className="min-h-[38px] min-w-[38px] rounded-md flex items-center justify-center text-[#f4f4f6] hover:bg-white/8 active:scale-95 transition"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            <div className="w-px h-5 bg-white/10 mx-0.5" />

            <button
              type="button"
              onClick={() => onSetPlaybackMode(playbackMode === 'loop' ? 'pingpong' : 'loop')}
              className={`min-h-[38px] px-2.5 rounded-md text-xs font-medium flex items-center gap-1 transition whitespace-nowrap ${
                playbackMode === 'pingpong'
                  ? 'bg-[#f4f4f6] text-[#111214]'
                  : 'text-[#9aa0aa] hover:text-white hover:bg-white/8'
              }`}
            >
              {playbackMode === 'pingpong' ? (
                <ArrowLeftRight className="w-3.5 h-3.5" />
              ) : (
                <Repeat className="w-3.5 h-3.5" />
              )}
              {playbackMode === 'pingpong' ? t('timeline.bounce') : t('timeline.loop')}
            </button>
          </div>
        </div>

        {/* Compact Timing Inspector */}
        <aside className="w-full landscape:w-[276px] lg:w-[296px] shrink-0 bg-[#191b1f] border-t landscape:border-t-0 landscape:border-l lg:border-t-0 lg:border-l border-white/8 overflow-y-auto p-3 space-y-3.5">
          <section className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#f4f4f6]">{t('timeline.wholeAnimation')}</h3>
              <span className="font-mono tabular-nums text-[10px] text-[#9aa0aa] truncate">
                {t('timeline.fpsSummary', {
                  count: frames.length,
                  duration: formatDuration(totalMs),
                  fps: effectiveFps,
                })}
              </span>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-[#9aa0aa]">
                <span>{t('timeline.speedAll')}</span>
                <span className="font-mono tabular-nums text-[#f4f4f6]">{defaultFps} fps</span>
              </div>
              <input
                type="range"
                min={1}
                max={24}
                step={1}
                value={defaultFps}
                onChange={(e) => onSetAllFps(Number(e.target.value))}
                className="studio-slider w-full"
              />
            </div>

            <div className="space-y-1.5">
              <span className="text-[11px] text-[#9aa0aa] block">{t('timeline.fitTotal')}</span>
              <div className="grid grid-cols-4 gap-1">
                {[1000, 2000, 3000, 5000].map((ms) => (
                  <button
                    key={ms}
                    type="button"
                    onClick={() => onScaleTotalDuration(ms)}
                    className="min-h-[34px] rounded-md bg-[#22252b] hover:bg-[#2c3038] text-[11px] font-mono tabular-nums text-[#f4f4f6] transition active:scale-95"
                  >
                    {ms / 1000}s
                  </button>
                ))}
              </div>
              <div className="flex gap-1.5">
                <input
                  type="number"
                  inputMode="decimal"
                  min="0.2"
                  max="300"
                  step="0.5"
                  value={customTotalSec}
                  onChange={(e) => setCustomTotalSec(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && applyCustomTotal()}
                  placeholder={t('timeline.customSeconds')}
                  className="flex-1 min-h-[36px] px-2.5 rounded-md bg-[#111214] border border-white/10 text-xs font-mono tabular-nums text-[#f4f4f6] placeholder:text-[#666b75] focus:outline-none focus:border-[#f04438]"
                />
                <button
                  type="button"
                  onClick={applyCustomTotal}
                  className="min-h-[36px] px-3 rounded-md bg-[#22252b] hover:bg-[#2d3139] text-xs font-medium text-[#f4f4f6] whitespace-nowrap"
                >
                  {t('timeline.apply')}
                </button>
              </div>
            </div>
          </section>

          <div className="h-px bg-white/8" />

          {activeFrame && (
            <section className="space-y-2">
              <div className="flex items-baseline justify-between">
                <h3 className="text-xs font-semibold text-[#f4f4f6]">
                  {t('timeline.frameDuration', { num: safeIndex + 1 })}
                </h3>
                <span className="font-mono tabular-nums text-[11px] text-[#f04438] font-medium">
                  {formatDuration(activeFrame.durationMs)}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onSetFrameDuration(safeIndex, Math.max(40, activeFrame.durationMs - 40))
                  }
                  aria-label="-"
                  className="min-h-[38px] min-w-[38px] rounded-md bg-[#22252b] hover:bg-[#2c3038] flex items-center justify-center text-[#f4f4f6] active:scale-95 transition"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <input
                  type="range"
                  min={40}
                  max={2000}
                  step={10}
                  value={Math.min(2000, activeFrame.durationMs)}
                  onChange={(e) => onSetFrameDuration(safeIndex, Number(e.target.value))}
                  className="studio-slider flex-1"
                />
                <button
                  type="button"
                  onClick={() =>
                    onSetFrameDuration(safeIndex, Math.min(10000, activeFrame.durationMs + 40))
                  }
                  aria-label="+"
                  className="min-h-[38px] min-w-[38px] rounded-md bg-[#22252b] hover:bg-[#2c3038] flex items-center justify-center text-[#f4f4f6] active:scale-95 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-4 gap-1">
                {[1, 2, 3, 5].map((mult) => {
                  const targetMs = Math.max(40, baseFrameMs * mult);
                  const isMatch = Math.abs(activeFrame.durationMs - targetMs) <= 15;
                  return (
                    <button
                      key={mult}
                      type="button"
                      onClick={() => onSetFrameDuration(safeIndex, targetMs)}
                      className={`min-h-[34px] rounded-md text-[11px] font-mono tabular-nums transition active:scale-95 ${
                        isMatch
                          ? 'bg-[#f4f4f6] text-[#111214] font-semibold'
                          : 'bg-[#22252b] text-[#f4f4f6] hover:bg-[#2c3038]'
                      }`}
                    >
                      {mult}×
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                <button
                  type="button"
                  disabled={safeIndex === 0}
                  onClick={() => onMoveFrame(safeIndex, safeIndex - 1)}
                  className="min-h-[38px] px-2.5 rounded-md bg-[#22252b] hover:bg-[#2c3038] disabled:opacity-35 text-[11px] font-medium text-[#f4f4f6] flex items-center justify-center gap-1"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  {t('timeline.moveLeft')}
                </button>
                <button
                  type="button"
                  disabled={safeIndex >= frames.length - 1}
                  onClick={() => onMoveFrame(safeIndex, safeIndex + 1)}
                  className="min-h-[38px] px-2.5 rounded-md bg-[#22252b] hover:bg-[#2c3038] disabled:opacity-35 text-[11px] font-medium text-[#f4f4f6] flex items-center justify-center gap-1"
                >
                  {t('timeline.moveRight')}
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onDuplicateFrame(safeIndex)}
                  className="min-h-[38px] px-2.5 rounded-md bg-[#22252b] hover:bg-[#2c3038] text-[11px] font-medium text-[#f4f4f6] flex items-center justify-center gap-1"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {t('timeline.duplicate')}
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteFrame(safeIndex)}
                  className="min-h-[38px] px-2.5 rounded-md bg-[#22252b] hover:bg-[#f04438]/20 text-[11px] font-medium text-[#f97066] flex items-center justify-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {t('timeline.delete')}
                </button>
              </div>
            </section>
          )}

          <div className="h-px bg-white/8" />

          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => onInsertPhotos(safeIndex)}
              className="flex-1 min-h-[38px] px-2.5 rounded-md bg-[#22252b] hover:bg-[#2c3038] text-[11px] font-medium text-[#f4f4f6] flex items-center justify-center gap-1 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              {t('timeline.addAfter', { num: safeIndex + 1 })}
            </button>
            <button
              type="button"
              onClick={onReverseFrames}
              className="min-h-[38px] px-2.5 rounded-md bg-[#22252b] hover:bg-[#2c3038] text-[11px] font-medium text-[#f4f4f6] flex items-center justify-center gap-1 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {t('timeline.reverse')}
            </button>
            {canUndo && (
              <button
                type="button"
                onClick={onUndo}
                className="min-h-[38px] px-2.5 rounded-md bg-[#22252b] hover:bg-[#2c3038] text-[11px] font-medium text-[#f4f4f6] flex items-center justify-center gap-1 whitespace-nowrap"
              >
                <Undo2 className="w-3.5 h-3.5" />
                {t('timeline.undo')}
              </button>
            )}
          </div>
        </aside>
      </div>

      {/* Compact Proportional Timeline Strip */}
      <div className="bg-[#141619] border-t border-white/8 px-2 py-2 overflow-x-auto shrink-0">
        <div className="flex items-stretch gap-1.5 min-w-max">
          {frames.map((frame, i) => {
            const isActive = i === safeIndex;
            const widthPx = Math.max(62, Math.min(156, Math.round(58 + (frame.durationMs / 1000) * 56)));
            return (
              <button
                key={frame.id}
                ref={isActive ? activeCardRef : null}
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  onSelect(i);
                }}
                style={{ width: `${widthPx}px` }}
                className={`relative h-[60px] rounded-md overflow-hidden bg-black shrink-0 transition active:scale-[0.98] ${
                  isActive
                    ? 'ring-2 ring-[#f04438] ring-offset-1 ring-offset-[#141619]'
                    : 'ring-1 ring-white/12 opacity-85 hover:opacity-100'
                }`}
              >
                <img
                  src={frame.dataUrl}
                  alt={`#${i + 1}`}
                  className="w-full h-full object-cover pointer-events-none"
                  draggable={false}
                />
                <div className="absolute inset-x-0 bottom-0 flex items-center justify-between px-1.5 py-0.5 bg-gradient-to-t from-black/85 via-black/40 to-transparent text-[10px] font-mono tabular-nums text-white leading-tight">
                  <span className="font-semibold">#{i + 1}</span>
                  <span>{formatDuration(frame.durationMs)}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
