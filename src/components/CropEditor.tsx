import { useEffect, useRef, useState } from 'react';
import { RotateCw, FlipHorizontal2, RotateCcw, Layers, Check } from 'lucide-react';
import type { CropPreset, CropRect, FrameTransform, StopMotionFrame } from '../types/stopmotion';
import { clampCrop, fitCropToPreset, getPresetAspect, getRotatedSize, loadImage } from '../lib/imageUtils';
import { useI18n } from '../lib/i18n';

interface CropEditorProps {
  frames: StopMotionFrame[];
  activeIndex: number;
  transform: FrameTransform;
  onChangeTransform: (next: FrameTransform) => void;
  onDone: () => void;
}

type DragHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se' | null;

const PRESETS: { id: CropPreset; labelKey?: string; label?: string }[] = [
  { id: 'free', labelKey: 'crop.free' },
  { id: '1:1', label: '1:1' },
  { id: '4:3', label: '4:3' },
  { id: '3:4', label: '3:4' },
  { id: '16:9', label: '16:9' },
  { id: '9:16', label: '9:16' },
];

export function CropEditor({
  frames,
  activeIndex,
  transform,
  onChangeTransform,
  onDone,
}: CropEditorProps) {
  const { t } = useI18n();
  const [ghostAll, setGhostAll] = useState(false);
  const [canvasSize, setCanvasSize] = useState({ width: 640, height: 480 });
  const stageRef = useRef<HTMLDivElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const dragRef = useRef<{
    handle: DragHandle;
    startX: number;
    startY: number;
    startCrop: CropRect;
    rectW: number;
    rectH: number;
  } | null>(null);

  const activeFrame = frames[Math.max(0, Math.min(frames.length - 1, activeIndex))] ?? null;

  useEffect(() => {
    if (!activeFrame || !previewCanvasRef.current) return;
    let cancelled = false;

    const draw = async () => {
      const mainImg = await loadImage(activeFrame.dataUrl);
      if (cancelled || !previewCanvasRef.current) return;

      const rot = getRotatedSize(
        mainImg.naturalWidth || mainImg.width,
        mainImg.naturalHeight || mainImg.height,
        transform.rotation
      );
      const canvas = previewCanvasRef.current;
      canvas.width = rot.width;
      canvas.height = rot.height;
      setCanvasSize({ width: rot.width, height: rot.height });

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const drawOne = (img: HTMLImageElement, alpha: number) => {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(rot.width / 2, rot.height / 2);
        if (transform.flipX) ctx.scale(-1, 1);
        ctx.rotate((transform.rotation * Math.PI) / 180);
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        ctx.drawImage(img, -w / 2, -h / 2, w, h);
        ctx.restore();
      };

      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, rot.width, rot.height);
      drawOne(mainImg, 1);

      if (ghostAll && frames.length > 1) {
        const samples = [frames[0], frames[Math.floor(frames.length / 2)], frames[frames.length - 1]];
        for (const s of samples) {
          if (s.id === activeFrame.id) continue;
          try {
            const gi = await loadImage(s.dataUrl);
            if (!cancelled) drawOne(gi, 0.25);
          } catch {
            // ignore
          }
        }
      }
    };

    void draw();
    return () => {
      cancelled = true;
    };
  }, [activeFrame, frames, ghostAll, transform.rotation, transform.flipX]);

  const containerAspect = canvasSize.width / Math.max(1, canvasSize.height);

  const handlePreset = (preset: CropPreset) => {
    const crop = fitCropToPreset(preset, containerAspect, transform.crop);
    onChangeTransform({ ...transform, preset, crop });
  };

  const handleRotate = () => {
    const nextRot = ((transform.rotation + 90) % 360) as 0 | 90 | 180 | 270;
    onChangeTransform({
      ...transform,
      rotation: nextRot,
      crop: { x: 0, y: 0, w: 1, h: 1 },
      preset: 'free',
    });
  };

  const startDrag = (handle: DragHandle, e: React.PointerEvent) => {
    e.stopPropagation();
    const box = stageRef.current?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    dragRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: { ...transform.crop },
      rectW: box.width,
      rectH: box.height,
    };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || !d.handle) return;

    const dx = (e.clientX - d.startX) / d.rectW;
    const dy = (e.clientY - d.startY) / d.rectH;
    const s = d.startCrop;
    const min = 0.14;
    const aspect = getPresetAspect(transform.preset);
    const normRatio = aspect ? aspect / containerAspect : null;

    if (d.handle === 'move') {
      const next = clampCrop({ ...s, x: s.x + dx, y: s.y + dy });
      onChangeTransform({ ...transform, crop: next });
      return;
    }

    let x1 = s.x;
    let y1 = s.y;
    let x2 = s.x + s.w;
    let y2 = s.y + s.h;

    if (d.handle.includes('w')) x1 = Math.max(0, Math.min(x2 - min, s.x + dx));
    if (d.handle.includes('e')) x2 = Math.min(1, Math.max(x1 + min, s.x + s.w + dx));
    if (d.handle.includes('n')) y1 = Math.max(0, Math.min(y2 - min, s.y + dy));
    if (d.handle.includes('s')) y2 = Math.min(1, Math.max(y1 + min, s.y + s.h + dy));

    let w = x2 - x1;
    let h = y2 - y1;

    if (normRatio) {
      const targetH = w / normRatio;
      if (targetH <= 1 && targetH >= min) {
        h = targetH;
      } else {
        h = Math.max(min, Math.min(1, targetH));
        w = Math.max(min, Math.min(1, h * normRatio));
      }
      if (d.handle.includes('w')) x1 = x2 - w;
      if (d.handle.includes('n')) y1 = y2 - h;
    }

    onChangeTransform({
      ...transform,
      crop: clampCrop({ x: x1, y: y1, w, h }),
    });
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  if (!activeFrame) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-2">
        <h2 className="text-base font-semibold text-[#f4f4f6]">{t('crop.emptyTitle')}</h2>
        <p className="text-xs text-[#9aa0aa] max-w-sm">{t('crop.emptyBody')}</p>
      </div>
    );
  }

  const c = transform.crop;
  const outputPxW = Math.round(canvasSize.width * c.w);
  const outputPxH = Math.round(canvasSize.height * c.h);

  return (
    <div className="flex-1 min-h-0 flex flex-col landscape:flex-row lg:flex-row overflow-hidden">
      <div
        className="flex-1 min-h-0 stage-backdrop flex items-center justify-center p-2.5 overflow-hidden select-none touch-none"
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div
          ref={stageRef}
          className="relative max-w-full max-h-full shadow-2xl"
          style={{ aspectRatio: `${canvasSize.width} / ${canvasSize.height}` }}
        >
          <canvas ref={previewCanvasRef} className="block w-full h-full rounded-sm" />

          <div
            className="pointer-events-none absolute top-0 left-0 right-0 crop-dim"
            style={{ height: `${c.y * 100}%` }}
          />
          <div
            className="pointer-events-none absolute bottom-0 left-0 right-0 crop-dim"
            style={{ height: `${(1 - c.y - c.h) * 100}%` }}
          />
          <div
            className="pointer-events-none absolute crop-dim"
            style={{
              top: `${c.y * 100}%`,
              height: `${c.h * 100}%`,
              left: 0,
              width: `${c.x * 100}%`,
            }}
          />
          <div
            className="pointer-events-none absolute crop-dim"
            style={{
              top: `${c.y * 100}%`,
              height: `${c.h * 100}%`,
              right: 0,
              width: `${(1 - c.x - c.w) * 100}%`,
            }}
          />

          <div
            onPointerDown={(e) => startDrag('move', e)}
            style={{
              left: `${c.x * 100}%`,
              top: `${c.y * 100}%`,
              width: `${c.w * 100}%`,
              height: `${c.h * 100}%`,
            }}
            className="absolute border-2 border-[#f4f4f6] cursor-move shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
          >
            <div className="pointer-events-none absolute inset-y-0 left-1/3 w-px bg-white/30" />
            <div className="pointer-events-none absolute inset-y-0 left-2/3 w-px bg-white/30" />
            <div className="pointer-events-none absolute inset-x-0 top-1/3 h-px bg-white/30" />
            <div className="pointer-events-none absolute inset-x-0 top-2/3 h-px bg-white/30" />

            {(
              [
                { id: 'nw', cls: '-top-5 -left-5', corner: 'border-t-4 border-l-4 top-4 left-4' },
                { id: 'ne', cls: '-top-5 -right-5', corner: 'border-t-4 border-r-4 top-4 right-4' },
                { id: 'sw', cls: '-bottom-5 -left-5', corner: 'border-b-4 border-l-4 bottom-4 left-4' },
                { id: 'se', cls: '-bottom-5 -right-5', corner: 'border-b-4 border-r-4 bottom-4 right-4' },
              ] as const
            ).map((h) => (
              <div
                key={h.id}
                onPointerDown={(e) => startDrag(h.id, e)}
                className={`absolute w-11 h-11 flex items-center justify-center cursor-nwse-resize ${h.cls}`}
                aria-label={`Resize ${h.id}`}
              >
                <span className={`absolute w-4 h-4 border-[#f04438] ${h.corner}`} />
              </div>
            ))}
          </div>
        </div>
      </div>

      <aside className="w-full landscape:w-[260px] lg:w-[280px] shrink-0 bg-[#191b1f] border-t landscape:border-t-0 landscape:border-l lg:border-t-0 lg:border-l border-white/8 p-3 space-y-3.5 overflow-y-auto">
        <div className="flex items-baseline justify-between">
          <h3 className="text-xs font-semibold text-[#f4f4f6]">{t('crop.title')}</h3>
          <span className="font-mono tabular-nums text-[11px] text-[#9aa0aa]">
            {outputPxW} × {outputPxH}
          </span>
        </div>

        <div className="space-y-1.5">
          <span className="text-[11px] text-[#9aa0aa]">{t('crop.aspectRatio')}</span>
          <div className="grid grid-cols-3 gap-1.5">
            {PRESETS.map((p) => {
              const active = transform.preset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handlePreset(p.id)}
                  className={`min-h-[38px] rounded-md text-xs font-medium transition active:scale-95 ${
                    active
                      ? 'bg-[#f4f4f6] text-[#111214] font-semibold'
                      : 'bg-[#22252b] text-[#f4f4f6] hover:bg-[#2c3038]'
                  }`}
                >
                  {p.labelKey ? t(p.labelKey) : p.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="text-[11px] text-[#9aa0aa]">{t('crop.orientation')}</span>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={handleRotate}
              className="min-h-[40px] rounded-md bg-[#22252b] hover:bg-[#2c3038] text-xs font-medium text-[#f4f4f6] flex items-center justify-center gap-1.5 active:scale-95 transition"
            >
              <RotateCw className="w-3.5 h-3.5" />
              {t('crop.rotate90')}
            </button>
            <button
              type="button"
              onClick={() => onChangeTransform({ ...transform, flipX: !transform.flipX })}
              className={`min-h-[40px] rounded-md text-xs font-medium flex items-center justify-center gap-1.5 active:scale-95 transition ${
                transform.flipX
                  ? 'bg-[#f4f4f6] text-[#111214] font-semibold'
                  : 'bg-[#22252b] text-[#f4f4f6] hover:bg-[#2c3038]'
              }`}
            >
              <FlipHorizontal2 className="w-3.5 h-3.5" />
              {t('crop.mirror')}
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setGhostAll((g) => !g)}
          className={`min-h-[40px] w-full rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition active:scale-95 ${
            ghostAll
              ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
              : 'bg-[#22252b] text-[#f4f4f6] hover:bg-[#2c3038]'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          {ghostAll ? t('crop.showingMotionGuide') : t('crop.showMotionGuide')}
        </button>

        <p className="text-[11px] text-[#9aa0aa] leading-relaxed">
          {t('crop.hint', { count: frames.length })}
        </p>

        <div className="flex gap-1.5 pt-0.5">
          <button
            type="button"
            onClick={() =>
              onChangeTransform({
                crop: { x: 0, y: 0, w: 1, h: 1 },
                preset: 'free',
                rotation: 0,
                flipX: false,
              })
            }
            className="min-h-[42px] px-3 rounded-md bg-[#22252b] hover:bg-[#2c3038] text-xs font-medium text-[#9aa0aa] hover:text-[#f4f4f6] flex items-center justify-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {t('crop.reset')}
          </button>
          <button
            type="button"
            onClick={onDone}
            className="flex-1 min-h-[42px] px-3 rounded-md bg-[#f04438] hover:bg-[#f95a4e] text-white text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-[0.98] transition"
          >
            <Check className="w-3.5 h-3.5" />
            {t('crop.done')}
          </button>
        </div>
      </aside>
    </div>
  );
}
