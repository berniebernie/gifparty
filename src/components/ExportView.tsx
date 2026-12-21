import { useEffect, useRef, useState } from 'react';
import {
  Download,
  PartyPopper,
  Film,
  Image as ImageIcon,
  Share2,
  CheckCircle2,
  ArrowRight,
  Repeat,
  ArrowLeftRight,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import type {
  ExportResolution,
  FrameTransform,
  PartyItem,
  PlaybackMode,
  StopMotionFrame,
} from '../types/stopmotion';
import {
  expandPlaybackFrames,
  formatBytes,
  formatDuration,
  getOutputDimensions,
  loadImage,
  renderTransformedFrameToCanvas,
} from '../lib/imageUtils';
import {
  downloadBlob,
  encodeGif,
  encodeMp4,
  publishToPartyWall,
  type ExportLabels,
  type ExportProgress,
} from '../lib/exporter';
import { useI18n } from '../lib/i18n';

interface ExportViewProps {
  frames: StopMotionFrame[];
  transform: FrameTransform;
  playbackMode: PlaybackMode;
  title: string;
  creator: string;
  onChangeTitle: (v: string) => void;
  onChangeCreator: (v: string) => void;
  onChangePlaybackMode: (m: PlaybackMode) => void;
  onOpenParty: () => void;
  onGoCapture: () => void;
}

const RESOLUTIONS: { value: ExportResolution; label: string }[] = [
  { value: 480, label: '480px' },
  { value: 720, label: '720px' },
  { value: 1080, label: '1080px' },
];

export function ExportView({
  frames,
  transform,
  playbackMode,
  title,
  creator,
  onChangeTitle,
  onChangeCreator,
  onChangePlaybackMode,
  onOpenParty,
  onGoCapture,
}: ExportViewProps) {
  const { t } = useI18n();
  const [resolution, setResolution] = useState<ExportResolution>(720);
  const [busyAction, setBusyAction] = useState<'gif' | 'mp4' | 'party' | null>(null);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [error, setError] = useState<string>('');
  const [lastResult, setLastResult] = useState<{
    kind: 'gif' | 'mp4' | 'webm';
    blob: Blob;
    filename: string;
    sizeBytes: number;
  } | null>(null);
  const [publishedItem, setPublishedItem] = useState<PartyItem | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const sequence = expandPlaybackFrames(frames, playbackMode);
  const totalMs = sequence.reduce((acc, f) => acc + f.durationMs, 0);

  const exportLabels: ExportLabels = {
    prepGif: t('export.phasePrepGif'),
    encodeGif: (current, total) => t('export.phaseEncodeGif', { current, total }),
    finalizeGif: t('export.phaseFinalizeGif'),
    prepMp4: t('export.phasePrepMp4'),
    encodeMp4: (current, total) => t('export.phaseEncodeMp4', { current, total }),
    encodeMp4Server: t('export.phaseEncodeMp4Server'),
    mp4Ready: t('export.phaseMp4Ready'),
  };

  useEffect(() => {
    if (frames.length === 0 || !previewCanvasRef.current) return;
    let cancelled = false;
    let timerId: number | null = null;
    const seq = expandPlaybackFrames(frames, playbackMode);
    let idx = 0;
    const cache = new Map<string, HTMLImageElement>();

    const step = async () => {
      if (cancelled || !previewCanvasRef.current) return;
      const frame = seq[idx % seq.length];
      try {
        let img = cache.get(frame.id);
        if (!img) {
          img = await loadImage(frame.dataUrl);
          cache.set(frame.id, img);
        }
        if (cancelled || !previewCanvasRef.current) return;
        const dims = getOutputDimensions(
          img.naturalWidth || img.width,
          img.naturalHeight || img.height,
          transform,
          Math.min(resolution, 720)
        );
        renderTransformedFrameToCanvas(img, transform, previewCanvasRef.current, dims.width, dims.height);
      } catch {
        // skip
      }
      idx = (idx + 1) % seq.length;
      timerId = window.setTimeout(step, Math.max(30, frame.durationMs));
    };

    void step();
    return () => {
      cancelled = true;
      if (timerId !== null) clearTimeout(timerId);
    };
  }, [frames, playbackMode, transform, resolution]);

  const safeSlug =
    (title.trim() || 'gifparty')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'gifparty';

  const handleDownloadGif = async () => {
    setError('');
    setBusyAction('gif');
    setProgress({ phase: t('export.phasePrepGif'), progress: 0 });
    try {
      const res = await encodeGif(
        frames,
        transform,
        resolution,
        playbackMode,
        setProgress,
        exportLabels
      );
      const filename = `${safeSlug}.gif`;
      downloadBlob(res.blob, filename);
      setLastResult({ kind: 'gif', blob: res.blob, filename, sizeBytes: res.blob.size });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GIF export failed.');
    } finally {
      setBusyAction(null);
      setProgress(null);
    }
  };

  const handleDownloadMp4 = async () => {
    setError('');
    setBusyAction('mp4');
    setProgress({ phase: t('export.phasePrepMp4'), progress: 0 });
    try {
      const res = await encodeMp4(
        frames,
        transform,
        resolution,
        playbackMode,
        setProgress,
        exportLabels
      );
      const filename = `${safeSlug}.${res.ext}`;
      downloadBlob(res.blob, filename);
      setLastResult({ kind: res.ext, blob: res.blob, filename, sizeBytes: res.blob.size });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'MP4 export failed.');
    } finally {
      setBusyAction(null);
      setProgress(null);
    }
  };

  const handlePostToParty = async () => {
    setError('');
    setPublishedItem(null);
    setBusyAction('party');
    setProgress({ phase: t('export.phasePartyGif'), progress: 0 });
    try {
      const partyRes: ExportResolution = resolution > 720 ? 720 : resolution;
      const gifRes = await encodeGif(
        frames,
        transform,
        partyRes,
        playbackMode,
        (p) => setProgress({ phase: p.phase, progress: p.progress * 0.8 }),
        exportLabels
      );

      setProgress({ phase: t('export.phasePartyUpload'), progress: 0.9 });

      const item = await publishToPartyWall({
        gifBlob: gifRes.blob,
        title: title.trim() || 'Untitled animation',
        creator: creator.trim() || 'Guest Animator',
        width: gifRes.width,
        height: gifRes.height,
        frameCount: gifRes.frameCount,
        durationMs: gifRes.durationMs,
      });

      setPublishedItem(item);
      setLastResult({
        kind: 'gif',
        blob: gifRes.blob,
        filename: `${safeSlug}.gif`,
        sizeBytes: gifRes.blob.size,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not post to GIF Party wall.');
    } finally {
      setBusyAction(null);
      setProgress(null);
    }
  };

  const handleNativeShare = async () => {
    if (!lastResult || typeof navigator === 'undefined' || !navigator.share) return;
    try {
      const mime =
        lastResult.kind === 'gif'
          ? 'image/gif'
          : lastResult.kind === 'webm'
            ? 'video/webm'
            : 'video/mp4';
      const file = new File([lastResult.blob], lastResult.filename, { type: mime });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: title.trim() || 'GifParty.xyz',
        });
      }
    } catch {
      // User dismissed share sheet
    }
  };

  const canShareFiles =
    Boolean(lastResult) &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function';

  if (frames.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3">
        <h2 className="text-base font-semibold text-[#f4f4f6]">{t('export.emptyTitle')}</h2>
        <p className="text-xs text-[#9aa0aa] max-w-sm">{t('export.emptyBody')}</p>
        <button
          type="button"
          onClick={onGoCapture}
          className="min-h-[42px] px-5 rounded-lg bg-[#f04438] text-white font-semibold text-xs"
        >
          {t('export.goToCamera')}
        </button>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col landscape:flex-row lg:flex-row overflow-y-auto landscape:overflow-hidden lg:overflow-hidden">
      <div className="flex-1 min-h-[200px] stage-backdrop flex flex-col items-center justify-center p-2.5">
        <canvas
          ref={previewCanvasRef}
          className="max-w-full max-h-[calc(100%-26px)] rounded-sm shadow-2xl"
        />
        <p className="mt-2 text-[11px] font-mono tabular-nums text-[#9aa0aa]">
          {t('export.summary', {
            count: sequence.length,
            duration: formatDuration(totalMs),
            mode: playbackMode === 'pingpong' ? t('export.bounce') : t('export.loop'),
          })}
        </p>
      </div>

      <aside className="w-full landscape:w-[310px] lg:w-[330px] shrink-0 bg-[#191b1f] border-t landscape:border-t-0 landscape:border-l lg:border-t-0 lg:border-l border-white/8 p-3.5 space-y-3.5 overflow-y-auto">
        <div className="space-y-0.5">
          <h2 className="text-sm font-semibold text-[#f4f4f6]">{t('export.title')}</h2>
          <p className="text-[11px] text-[#9aa0aa]">{t('export.subtitle')}</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 landscape:grid-cols-1 gap-2">
          <label className="space-y-1 block">
            <span className="text-[11px] text-[#9aa0aa]">{t('export.clipTitle')}</span>
            <input
              type="text"
              maxLength={60}
              value={title}
              onChange={(e) => onChangeTitle(e.target.value)}
              placeholder={t('export.clipTitlePlaceholder')}
              className="w-full min-h-[38px] px-3 rounded-md bg-[#111214] border border-white/10 text-xs text-[#f4f4f6] placeholder:text-[#666b75] focus:outline-none focus:border-[#f04438]"
            />
          </label>
          <label className="space-y-1 block">
            <span className="text-[11px] text-[#9aa0aa]">{t('export.creator')}</span>
            <input
              type="text"
              maxLength={40}
              value={creator}
              onChange={(e) => onChangeCreator(e.target.value)}
              placeholder={t('export.creatorPlaceholder')}
              className="w-full min-h-[38px] px-3 rounded-md bg-[#111214] border border-white/10 text-xs text-[#f4f4f6] placeholder:text-[#666b75] focus:outline-none focus:border-[#f04438]"
            />
          </label>
        </div>

        <div className="space-y-2.5">
          <div className="space-y-1">
            <span className="text-[11px] text-[#9aa0aa]">{t('export.size')}</span>
            <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#111214] rounded-lg border border-white/8">
              {RESOLUTIONS.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  onClick={() => setResolution(r.value)}
                  className={`min-h-[34px] rounded-md text-xs font-mono tabular-nums transition ${
                    resolution === r.value
                      ? 'bg-[#f4f4f6] text-[#111214] font-semibold'
                      : 'text-[#9aa0aa] hover:text-white'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <span className="text-[11px] text-[#9aa0aa]">{t('export.playback')}</span>
            <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#111214] rounded-lg border border-white/8">
              <button
                type="button"
                onClick={() => onChangePlaybackMode('loop')}
                className={`min-h-[34px] rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition ${
                  playbackMode === 'loop'
                    ? 'bg-[#f4f4f6] text-[#111214] font-semibold'
                    : 'text-[#9aa0aa] hover:text-white'
                }`}
              >
                <Repeat className="w-3.5 h-3.5" />
                {t('export.loop')}
              </button>
              <button
                type="button"
                onClick={() => onChangePlaybackMode('pingpong')}
                className={`min-h-[34px] rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition ${
                  playbackMode === 'pingpong'
                    ? 'bg-[#f4f4f6] text-[#111214] font-semibold'
                    : 'text-[#9aa0aa] hover:text-white'
                }`}
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                {t('export.bounce')}
              </button>
            </div>
          </div>
        </div>

        {progress && (
          <div className="space-y-1.5 p-2.5 rounded-lg bg-[#111214] border border-white/10">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#f4f4f6] flex items-center gap-1.5 truncate">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#f04438] shrink-0" />
                {progress.phase}
              </span>
              <span className="font-mono tabular-nums text-[#9aa0aa] shrink-0">
                {Math.round(progress.progress * 100)}%
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-[#f04438] transition-[width] duration-150"
                style={{ width: `${Math.max(4, Math.round(progress.progress * 100))}%` }}
              />
            </div>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 p-2.5 rounded-lg bg-[#f04438]/12 border border-[#f04438]/30 text-xs text-[#fca5a5]">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {publishedItem && (
          <div className="p-3 rounded-lg bg-emerald-500/12 border border-emerald-400/30 space-y-2">
            <div className="flex items-center gap-1.5 text-emerald-300 text-xs font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {t('export.liveOnParty')}
            </div>
            <button
              type="button"
              onClick={onOpenParty}
              className="min-h-[38px] w-full rounded-md bg-emerald-500 text-[#0c1410] font-semibold text-xs flex items-center justify-center gap-1.5 hover:bg-emerald-400 active:scale-[0.98] transition"
            >
              {t('export.openParty')}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="space-y-2 pt-0.5">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={handlePostToParty}
            className="min-h-[46px] w-full rounded-lg bg-[#f04438] hover:bg-[#f95a4e] disabled:opacity-55 text-white font-semibold text-xs flex items-center justify-center gap-2 shadow-lg shadow-[#f04438]/20 active:scale-[0.98] transition"
          >
            {busyAction === 'party' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <PartyPopper className="w-4 h-4" />
            )}
            {t('export.postToParty')}
          </button>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={handleDownloadGif}
              className="min-h-[42px] rounded-lg bg-[#22252b] hover:bg-[#2c3038] disabled:opacity-55 text-[#f4f4f6] border border-white/10 font-medium text-xs flex items-center justify-center gap-1.5 active:scale-[0.98] transition"
            >
              {busyAction === 'gif' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ImageIcon className="w-3.5 h-3.5" />
              )}
              {t('export.saveGif')}
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={handleDownloadMp4}
              className="min-h-[42px] rounded-lg bg-[#22252b] hover:bg-[#2c3038] disabled:opacity-55 text-[#f4f4f6] border border-white/10 font-medium text-xs flex items-center justify-center gap-1.5 active:scale-[0.98] transition"
            >
              {busyAction === 'mp4' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Film className="w-3.5 h-3.5" />
              )}
              {t('export.saveMp4')}
            </button>
          </div>

          {lastResult && (
            <div className="flex items-center justify-between pt-0.5 text-[11px] text-[#9aa0aa]">
              <span className="font-mono tabular-nums truncate">
                {lastResult.filename} · {formatBytes(lastResult.sizeBytes)}
              </span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => downloadBlob(lastResult.blob, lastResult.filename)}
                  className="min-h-[32px] px-2 rounded-md hover:bg-white/8 text-[#f4f4f6] flex items-center gap-1"
                >
                  <Download className="w-3 h-3" />
                  {t('export.again')}
                </button>
                {canShareFiles && (
                  <button
                    type="button"
                    onClick={handleNativeShare}
                    className="min-h-[32px] px-2 rounded-md hover:bg-white/8 text-[#f4f4f6] flex items-center gap-1"
                  >
                    <Share2 className="w-3 h-3" />
                    {t('export.share')}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
