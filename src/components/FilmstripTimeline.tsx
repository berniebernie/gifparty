import { useEffect, useRef } from 'react';
import { Copy, Trash2, Upload } from 'lucide-react';
import type { StopMotionFrame } from '../types/stopmotion';
import { formatDuration } from '../lib/imageUtils';
import { useI18n } from '../lib/i18n';

interface FilmstripTimelineProps {
  frames: StopMotionFrame[];
  activeIndex: number;
  onSelect: (index: number) => void;
  onDuplicate: (index: number) => void;
  onDelete: (index: number) => void;
  onImport: () => void;
}

export function FilmstripTimeline({
  frames,
  activeIndex,
  onSelect,
  onDuplicate,
  onDelete,
  onImport,
}: FilmstripTimelineProps) {
  const { t } = useI18n();
  const activeThumbRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    activeThumbRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  }, [activeIndex, frames.length]);

  const totalMs = frames.reduce((acc, f) => acc + f.durationMs, 0);

  return (
    <div className="w-full bg-[#191b1f] border-t border-white/8 px-2 py-1.5 flex items-center gap-2 shrink-0">
      <div className="flex flex-col items-center justify-center shrink-0 min-w-[50px] pr-2 border-r border-white/8">
        <span className="font-mono tabular-nums text-[11px] font-semibold text-[#f4f4f6] leading-tight">
          {frames.length} {frames.length === 1 ? t('capture.fr') : t('capture.frs')}
        </span>
        <span className="font-mono tabular-nums text-[10px] text-[#9aa0aa] leading-tight">
          {formatDuration(totalMs)}
        </span>
      </div>

      <div className="flex-1 flex items-center gap-1.5 overflow-x-auto py-0.5 min-w-0">
        {frames.length === 0 ? (
          <button
            type="button"
            onClick={onImport}
            className="min-h-[44px] px-3 rounded-md border border-dashed border-white/15 text-xs text-[#9aa0aa] hover:text-[#f4f4f6] hover:border-white/30 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition"
          >
            <Upload className="w-3.5 h-3.5" />
            {t('capture.snapOrImport')}
          </button>
        ) : (
          frames.map((frame, i) => {
            const isActive = i === activeIndex;
            return (
              <button
                key={frame.id}
                ref={isActive ? activeThumbRef : null}
                type="button"
                onClick={() => onSelect(i)}
                className={`relative shrink-0 h-[44px] w-[58px] rounded-md overflow-hidden bg-black transition-transform active:scale-95 ${
                  isActive
                    ? 'ring-2 ring-[#f04438] ring-offset-1 ring-offset-[#191b1f]'
                    : 'ring-1 ring-white/12 opacity-80 hover:opacity-100'
                }`}
                aria-label={`${i + 1}, ${formatDuration(frame.durationMs)}`}
              >
                <img
                  src={frame.dataUrl}
                  alt={`#${i + 1}`}
                  className="w-full h-full object-cover pointer-events-none"
                  draggable={false}
                />
                <div className="absolute inset-x-0 bottom-0 flex items-center justify-between px-1 py-0.5 bg-gradient-to-t from-black/85 via-black/45 to-transparent text-[9px] font-mono tabular-nums text-white/95 leading-none">
                  <span>{i + 1}</span>
                  <span>{formatDuration(frame.durationMs)}</span>
                </div>
              </button>
            );
          })
        )}

        {frames.length > 0 && (
          <button
            type="button"
            onClick={onImport}
            aria-label={t('capture.importPhotos')}
            className="shrink-0 h-[44px] w-[40px] rounded-md border border-dashed border-white/18 bg-white/[0.03] text-[#9aa0aa] hover:text-white hover:border-white/35 flex items-center justify-center transition"
          >
            <Upload className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {frames.length > 0 && (
        <div className="flex items-center gap-1 shrink-0 pl-1.5 border-l border-white/8">
          <button
            type="button"
            onClick={() => onDuplicate(activeIndex)}
            aria-label={t('timeline.duplicate')}
            className="min-h-[40px] min-w-[38px] rounded-md bg-white/[0.04] hover:bg-white/[0.09] text-[#f4f4f6] flex items-center justify-center active:scale-95 transition"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onDelete(activeIndex)}
            aria-label={t('timeline.delete')}
            className="min-h-[40px] min-w-[38px] rounded-md bg-white/[0.04] hover:bg-[#f04438]/20 text-[#9aa0aa] hover:text-[#f97066] flex items-center justify-center active:scale-95 transition"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
