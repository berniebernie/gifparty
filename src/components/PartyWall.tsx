import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  ArrowLeft,
  Heart,
  Download,
  Trash2,
  QrCode,
  Play,
  X,
  ChevronLeft,
  ChevronRight,
  Copy,
  Check,
  Maximize2,
  Film,
  SlidersHorizontal,
  Grid2x2,
  Square,
  Tv,
} from 'lucide-react';
import type { PartyItem } from '../types/stopmotion';
import { formatDuration } from '../lib/imageUtils';
import { useI18n } from '../lib/i18n';
import { LanguageSwitcher } from './LanguageSwitcher';

type ProjectorMode = 'single' | 'clean' | 'tiled';
type TileGrid = '2x2' | '3x2' | '3x3' | '4x3';

interface ProjectorSettings {
  mode: ProjectorMode;
  secondsPerClip: number;
  fit: 'contain' | 'cover';
  showOverlay: boolean;
  showProgress: boolean;
  tileGrid: TileGrid;
  tileGap: 'none' | 'tight';
  cycleTiles: boolean;
}

const DEFAULT_PROJ: ProjectorSettings = {
  mode: 'single',
  secondsPerClip: 8,
  fit: 'contain',
  showOverlay: true,
  showProgress: true,
  tileGrid: '2x2',
  tileGap: 'none',
  cycleTiles: true,
};

const PROJ_STORAGE_KEY = 'stopframe-projector-settings';

function loadProjectorSettings(): ProjectorSettings {
  try {
    const raw = window.localStorage.getItem(PROJ_STORAGE_KEY);
    if (!raw) return DEFAULT_PROJ;
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_PROJ, ...parsed };
  } catch {
    return DEFAULT_PROJ;
  }
}

function getGridDims(grid: TileGrid): { cols: number; rows: number; count: number } {
  switch (grid) {
    case '3x2':
      return { cols: 3, rows: 2, count: 6 };
    case '3x3':
      return { cols: 3, rows: 3, count: 9 };
    case '4x3':
      return { cols: 4, rows: 3, count: 12 };
    default:
      return { cols: 2, rows: 2, count: 4 };
  }
}

interface PartyWallProps {
  onBackToStudio: () => void;
}

export function PartyWall({ onBackToStudio }: PartyWallProps) {
  const { t } = useI18n();
  const [items, setItems] = useState<PartyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [lanUrls, setLanUrls] = useState<string[]>([]);
  const [selectedUrl, setSelectedUrl] = useState('');
  const [spotlightId, setSpotlightId] = useState<string | null>(null);
  const [recentArrival, setRecentArrival] = useState<PartyItem | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Projector state
  const [projSettings, setProjSettings] = useState<ProjectorSettings>(loadProjectorSettings);
  const [showProjConfig, setShowProjConfig] = useState(false);
  const [projectorActive, setProjectorActive] = useState(false);
  const [slideshowIndex, setSlideshowIndex] = useState(0);
  const [tileOffset, setTileOffset] = useState(0);
  const [progressTick, setProgressTick] = useState(0);
  const [hudVisible, setHudVisible] = useState(false);
  const hudTimerRef = useRef<number | null>(null);

  const updateProj = useCallback((patch: Partial<ProjectorSettings>) => {
    setProjSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(PROJ_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const partyUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/party` : 'http://localhost:3000/party';

  useEffect(() => {
    fetch('/api/server-info')
      .then((r) => {
        if (!r.ok || !(r.headers.get('content-type') ?? '').includes('application/json')) return null;
        return r.json();
      })
      .then((data) => {
        if (data && Array.isArray(data.localUrls)) {
          setLanUrls(data.localUrls);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!showQr) return;
    const urlToEncode = selectedUrl || partyUrl;
    QRCode.toDataURL(urlToEncode, {
      width: 260,
      margin: 2,
      color: { dark: '#111214', light: '#f4f4f6' },
    })
      .then(setQrDataUrl)
      .catch(() => {});
  }, [showQr, selectedUrl, partyUrl]);

  useEffect(() => {
    let closed = false;
    let source: EventSource | null = null;
    let retryTimer: number | null = null;

    const connect = () => {
      if (closed) return;
      source = new EventSource('/api/party/stream');
      source.onopen = () => setConnected(true);

      source.addEventListener('init', (ev) => {
        try {
          const data = JSON.parse((ev as MessageEvent).data);
          if (Array.isArray(data?.items)) setItems(data.items);
        } catch {
          // ignore
        } finally {
          setLoading(false);
        }
      });

      source.addEventListener('item:created', (ev) => {
        try {
          const item = JSON.parse((ev as MessageEvent).data) as PartyItem;
          setItems((prev) => {
            if (prev.some((p) => p.id === item.id)) return prev;
            return [item, ...prev];
          });
          setRecentArrival(item);
          setTimeout(() => {
            setRecentArrival((curr) => (curr?.id === item.id ? null : curr));
          }, 4200);
        } catch {
          // ignore
        }
      });

      source.addEventListener('item:liked', (ev) => {
        try {
          const { id, likes } = JSON.parse((ev as MessageEvent).data) as { id: string; likes: number };
          setItems((prev) => prev.map((it) => (it.id === id ? { ...it, likes } : it)));
        } catch {
          // ignore
        }
      });

      source.addEventListener('item:deleted', (ev) => {
        try {
          const { id } = JSON.parse((ev as MessageEvent).data) as { id: string };
          setItems((prev) => prev.filter((it) => it.id !== id));
          setSpotlightId((curr) => (curr === id ? null : curr));
        } catch {
          // ignore
        }
      });

      source.onerror = () => {
        setConnected(false);
        source?.close();
        if (!closed) {
          retryTimer = window.setTimeout(connect, 2500);
        }
      };
    };

    connect();
    return () => {
      closed = true;
      source?.close();
      if (retryTimer !== null) clearTimeout(retryTimer);
    };
  }, []);

  // Auto-advance projector loop timer (Single, Clean, or Tiled rotation)
  useEffect(() => {
    if (!projectorActive || items.length === 0) return;

    const shouldAdvance =
      projSettings.mode !== 'tiled' || projSettings.cycleTiles;
    if (!shouldAdvance) return;

    const durationMs = Math.max(2, projSettings.secondsPerClip) * 1000;
    const gridCount = getGridDims(projSettings.tileGrid).count;

    setProgressTick((n) => n + 1);
    const timer = window.setInterval(() => {
      if (projSettings.mode === 'tiled') {
        setTileOffset((o) => (o + Math.min(items.length, gridCount)) % Math.max(1, items.length));
      } else {
        setSlideshowIndex((idx) => (idx + 1) % items.length);
      }
      setProgressTick((n) => n + 1);
    }, durationMs);

    return () => clearInterval(timer);
  }, [
    projectorActive,
    items.length,
    projSettings.mode,
    projSettings.secondsPerClip,
    projSettings.cycleTiles,
    projSettings.tileGrid,
  ]);

  // Escape exits projector cleanly; arrow keys navigate
  useEffect(() => {
    if (!projectorActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setProjectorActive(false);
      else if (e.key === 'ArrowRight' && items.length > 0) {
        setSlideshowIndex((i) => (i + 1) % items.length);
        setProgressTick((n) => n + 1);
      } else if (e.key === 'ArrowLeft' && items.length > 0) {
        setSlideshowIndex((i) => (i - 1 + items.length) % items.length);
        setProgressTick((n) => n + 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [projectorActive, items.length]);

  const revealHudTemporarily = useCallback(() => {
    setHudVisible(true);
    if (hudTimerRef.current !== null) clearTimeout(hudTimerRef.current);
    hudTimerRef.current = window.setTimeout(() => setHudVisible(false), 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (hudTimerRef.current !== null) clearTimeout(hudTimerRef.current);
    };
  }, []);

  const handleLike = useCallback(async (id: string) => {
    try {
      await fetch(`/api/party/items/${encodeURIComponent(id)}/like`, { method: 'POST' });
    } catch {
      // ignore
    }
  }, []);

  const handleDelete = useCallback(async (id: string) => {
    try {
      await fetch(`/api/party/items/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setConfirmDeleteId(null);
      setSpotlightId((curr) => (curr === id ? null : curr));
    } catch {
      // ignore
    }
  }, []);

  const copyShareUrl = async () => {
    const urlToCopy = selectedUrl || partyUrl;
    try {
      await navigator.clipboard.writeText(urlToCopy);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // ignore
    }
  };

  const spotlightItem = spotlightId ? items.find((i) => i.id === spotlightId) ?? null : null;
  const slideshowItem = items.length > 0 ? items[slideshowIndex % items.length] : null;

  const gridMeta = getGridDims(projSettings.tileGrid);
  const tiledItems = useMemo(() => {
    if (items.length === 0) return [];
    const list: { item: PartyItem; slotKey: string }[] = [];
    for (let i = 0; i < gridMeta.count; i++) {
      const idx = (tileOffset + i) % items.length;
      list.push({ item: items[idx], slotKey: `${i}-${items[idx].id}` });
    }
    return list;
  }, [items, tileOffset, gridMeta.count]);

  const effectiveOverlayVisible =
    projSettings.mode === 'single'
      ? projSettings.showOverlay || hudVisible
      : hudVisible;

  const fitClass = projSettings.fit === 'cover' ? 'object-cover' : 'object-contain';

  return (
    <div className="min-h-[100dvh] h-[100dvh] flex flex-col bg-[#111214] text-[#f4f4f6] overflow-hidden">
      {/* Compact Header */}
      <header className="h-[46px] shrink-0 px-2.5 sm:px-3.5 pt-safe flex items-center justify-between gap-2 border-b border-white/8 bg-[#191b1f]/95 backdrop-blur-md">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBackToStudio}
            className="min-h-[36px] px-2 -ml-1 rounded-md text-xs font-medium text-[#9aa0aa] hover:text-[#f4f4f6] hover:bg-white/8 flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {t('party.studio')}
          </button>
          <span className="h-3.5 w-px bg-white/12 shrink-0" />
          <h1 className="text-sm font-bold tracking-tight truncate">{t('party.title')}</h1>
          {connected && (
            <span className="hidden sm:inline text-[11px] text-[#9aa0aa] whitespace-nowrap shrink-0 font-mono tabular-nums">
              · {items.length} {items.length === 1 ? t('party.clip') : t('party.clips')} {t('party.live')}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <LanguageSwitcher />
          <button
            type="button"
            onClick={() => {
              setSelectedUrl(partyUrl);
              setShowQr(true);
            }}
            className="min-h-[36px] px-2.5 rounded-md bg-[#22252b] hover:bg-[#2c3038] text-xs font-medium text-[#f4f4f6] flex items-center gap-1 whitespace-nowrap"
          >
            <QrCode className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t('party.shareQr')}</span>
          </button>
          {items.length > 0 && (
            <button
              type="button"
              onClick={() => setShowProjConfig(true)}
              className="min-h-[36px] px-3 rounded-md bg-[#f04438] hover:bg-[#f95a4e] text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
            >
              <Play className="w-3 h-3 fill-current" />
              {t('party.projector')}
            </button>
          )}
        </div>
      </header>

      {/* Live Arrival Banner */}
      {recentArrival && !projectorActive && (
        <div className="shrink-0 bg-[#f04438] text-white px-3 py-1.5 flex items-center justify-between gap-2 text-xs animate-party-pop">
          <span className="truncate font-medium">
            {t('party.justPosted', { title: recentArrival.title, creator: recentArrival.creator })}
          </span>
          <button
            type="button"
            onClick={() => setSpotlightId(recentArrival.id)}
            className="min-h-[28px] px-2.5 rounded-md bg-white/20 hover:bg-white/30 text-[11px] font-semibold whitespace-nowrap"
          >
            {t('party.view')}
          </button>
        </div>
      )}

      {/* Main Gallery Wall */}
      <main className="flex-1 overflow-y-auto p-3 sm:p-4 pb-safe">
        {loading ? (
          <div className="h-full flex items-center justify-center text-xs text-[#9aa0aa]">
            {t('party.connecting')}
          </div>
        ) : items.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-3 max-w-md mx-auto px-4">
            <div className="w-12 h-12 rounded-xl bg-[#191b1f] border border-white/10 flex items-center justify-center text-[#9aa0aa]">
              <Film className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-semibold text-[#f4f4f6]">{t('party.emptyTitle')}</h2>
            <p className="text-xs text-[#9aa0aa] leading-relaxed">{t('party.emptyBody')}</p>
            <div className="flex flex-wrap justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={onBackToStudio}
                className="min-h-[42px] px-5 rounded-lg bg-[#f04438] text-white font-semibold text-xs"
              >
                {t('party.openStudio')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedUrl(partyUrl);
                  setShowQr(true);
                }}
                className="min-h-[42px] px-4 rounded-lg bg-[#22252b] text-[#f4f4f6] border border-white/10 font-medium text-xs flex items-center gap-1.5"
              >
                <QrCode className="w-3.5 h-3.5" />
                {t('party.showQr')}
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 max-w-[1600px] mx-auto">
            {items.map((item) => (
              <article
                key={item.id}
                className="bg-[#191b1f] border border-white/8 rounded-lg overflow-hidden flex flex-col animate-party-pop"
              >
                <button
                  type="button"
                  onClick={() => setSpotlightId(item.id)}
                  className="relative w-full aspect-[4/3] bg-black overflow-hidden group cursor-pointer"
                >
                  {item.gifUrl ? (
                    <img src={item.gifUrl} alt={item.title} className="w-full h-full object-contain" />
                  ) : item.mp4Url ? (
                    <video
                      src={item.mp4Url}
                      autoPlay
                      loop
                      muted
                      playsInline
                      className="w-full h-full object-contain"
                    />
                  ) : null}
                  <span className="absolute top-2 right-2 w-8 h-8 rounded-md bg-black/55 backdrop-blur-md text-white/90 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                    <Maximize2 className="w-3.5 h-3.5" />
                  </span>
                </button>

                <div className="p-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-xs font-semibold text-[#f4f4f6] truncate">{item.title}</h3>
                    <p className="text-[11px] text-[#9aa0aa] truncate font-mono tabular-nums">
                      {item.creator} · {item.frameCount}f · {formatDuration(item.durationMs)}
                    </p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleLike(item.id)}
                      aria-label={`${t('party.like')} ${item.title}`}
                      className="min-h-[36px] px-2 rounded-md bg-white/[0.04] hover:bg-[#f04438]/20 text-[#f4f4f6] flex items-center gap-1 text-[11px] font-mono tabular-nums active:scale-95 transition"
                    >
                      <Heart
                        className={`w-3.5 h-3.5 ${item.likes > 0 ? 'fill-[#f04438] text-[#f04438]' : 'text-[#9aa0aa]'}`}
                      />
                      {item.likes}
                    </button>
                    {(item.gifUrl || item.mp4Url) && (
                      <a
                        href={(item.gifUrl || item.mp4Url) as string}
                        download={`${item.title.replace(/[^a-z0-9-_]+/gi, '-')}.${item.gifUrl ? 'gif' : 'mp4'}`}
                        aria-label={t('party.download')}
                        className="min-h-[36px] min-w-[34px] rounded-md bg-white/[0.04] hover:bg-white/10 text-[#9aa0aa] hover:text-white flex items-center justify-center"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </main>

      {/* Spotlight Detail Modal */}
      {spotlightItem && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-3"
          onClick={() => {
            setSpotlightId(null);
            setConfirmDeleteId(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl bg-[#191b1f] border border-white/12 rounded-xl overflow-hidden flex flex-col max-h-[92dvh]"
          >
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/8">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold truncate">{spotlightItem.title}</h3>
                <p className="text-[11px] text-[#9aa0aa] font-mono tabular-nums">
                  {spotlightItem.creator} · {t('party.projFrames', { count: spotlightItem.frameCount })} ·{' '}
                  {formatDuration(spotlightItem.durationMs)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSpotlightId(null);
                  setConfirmDeleteId(null);
                }}
                aria-label={t('party.projClose')}
                className="min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-[#9aa0aa] hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 bg-black flex items-center justify-center p-2">
              {spotlightItem.gifUrl ? (
                <img
                  src={spotlightItem.gifUrl}
                  alt={spotlightItem.title}
                  className="max-w-full max-h-[68dvh] object-contain rounded-sm"
                />
              ) : spotlightItem.mp4Url ? (
                <video
                  src={spotlightItem.mp4Url}
                  autoPlay
                  loop
                  muted
                  playsInline
                  controls
                  className="max-w-full max-h-[68dvh] object-contain rounded-sm"
                />
              ) : null}
            </div>

            <div className="px-4 py-2.5 border-t border-white/8 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => handleLike(spotlightItem.id)}
                className="min-h-[38px] px-4 rounded-md bg-[#22252b] hover:bg-[#f04438]/20 text-xs font-medium flex items-center gap-1.5"
              >
                <Heart
                  className={`w-3.5 h-3.5 ${spotlightItem.likes > 0 ? 'fill-[#f04438] text-[#f04438]' : ''}`}
                />
                {spotlightItem.likes} {spotlightItem.likes === 1 ? t('party.like') : t('party.likes')}
              </button>

              <div className="flex items-center gap-1.5">
                {confirmDeleteId === spotlightItem.id ? (
                  <button
                    type="button"
                    onClick={() => handleDelete(spotlightItem.id)}
                    className="min-h-[38px] px-3 rounded-md bg-[#f04438] text-white text-xs font-semibold"
                  >
                    {t('party.confirmRemove')}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(spotlightItem.id)}
                    aria-label={t('party.confirmRemove')}
                    className="min-h-[38px] min-w-[38px] rounded-md bg-[#22252b] hover:bg-[#f04438]/20 text-[#9aa0aa] hover:text-[#f97066] flex items-center justify-center"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}

                {(spotlightItem.gifUrl || spotlightItem.mp4Url) && (
                  <a
                    href={(spotlightItem.gifUrl || spotlightItem.mp4Url) as string}
                    download={`${spotlightItem.title.replace(/[^a-z0-9-_]+/gi, '-')}.${spotlightItem.gifUrl ? 'gif' : 'mp4'}`}
                    className="min-h-[38px] px-4 rounded-md bg-[#f4f4f6] text-[#111214] font-semibold text-xs flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {t('party.download')}
                  </a>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Projector Options Modal */}
      {showProjConfig && (
        <div
          className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3"
          onClick={() => setShowProjConfig(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-[#191b1f] border border-white/12 rounded-xl p-4 space-y-4 max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">{t('party.projSettings')}</h3>
              <button
                type="button"
                onClick={() => setShowProjConfig(false)}
                aria-label={t('party.projClose')}
                className="min-h-[36px] min-w-[36px] rounded-md text-[#9aa0aa] hover:text-white flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Display Mode */}
            <div className="space-y-1.5">
              <span className="text-[11px] text-[#9aa0aa] block">{t('party.projMode')}</span>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'single', labelKey: 'party.projSingle', icon: Square },
                    { id: 'clean', labelKey: 'party.projClean', icon: Tv },
                    { id: 'tiled', labelKey: 'party.projTiled', icon: Grid2x2 },
                  ] as const
                ).map((m) => {
                  const Icon = m.icon;
                  const active = projSettings.mode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() =>
                        updateProj({
                          mode: m.id,
                          showOverlay: m.id === 'single',
                          showProgress: m.id === 'single',
                        })
                      }
                      className={`min-h-[58px] p-2 rounded-lg flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition ${
                        active
                          ? 'bg-[#f4f4f6] text-[#111214] font-semibold'
                          : 'bg-[#22252b] text-[#f4f4f6] hover:bg-[#2c3038]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span className="text-center leading-tight">{t(m.labelKey)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Loop Duration per Clip */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[#9aa0aa]">
                <span>{t('party.projDuration')}</span>
                <span className="font-mono tabular-nums text-[#f4f4f6]">
                  {projSettings.secondsPerClip}s
                </span>
              </div>
              <input
                type="range"
                min={2}
                max={60}
                step={1}
                value={projSettings.secondsPerClip}
                onChange={(e) => updateProj({ secondsPerClip: Number(e.target.value) })}
                className="studio-slider w-full"
              />
              <div className="grid grid-cols-6 gap-1">
                {[3, 5, 8, 12, 15, 30].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => updateProj({ secondsPerClip: sec })}
                    className={`min-h-[34px] rounded-md font-mono tabular-nums text-[11px] transition ${
                      projSettings.secondsPerClip === sec
                        ? 'bg-[#f4f4f6] text-[#111214] font-semibold'
                        : 'bg-[#22252b] text-[#f4f4f6]'
                    }`}
                  >
                    {sec}s
                  </button>
                ))}
              </div>
            </div>

            {/* Image Framing */}
            <div className="space-y-1.5">
              <span className="text-[11px] text-[#9aa0aa] block">{t('party.projFit')}</span>
              <div className="grid grid-cols-2 gap-1.5">
                {(['contain', 'cover'] as const).map((fit) => (
                  <button
                    key={fit}
                    type="button"
                    onClick={() => updateProj({ fit })}
                    className={`min-h-[38px] rounded-md text-xs font-medium transition ${
                      projSettings.fit === fit
                        ? 'bg-[#f4f4f6] text-[#111214] font-semibold'
                        : 'bg-[#22252b] text-[#f4f4f6]'
                    }`}
                  >
                    {fit === 'contain' ? t('party.projContain') : t('party.projCover')}
                  </button>
                ))}
              </div>
            </div>

            {/* Tiled Wall Options */}
            {projSettings.mode === 'tiled' && (
              <div className="space-y-3 pt-1 border-t border-white/8">
                <div className="space-y-1.5">
                  <span className="text-[11px] text-[#9aa0aa] block">{t('party.projGrid')}</span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(['2x2', '3x2', '3x3', '4x3'] as TileGrid[]).map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => updateProj({ tileGrid: g })}
                        className={`min-h-[36px] rounded-md font-mono tabular-nums text-xs transition ${
                          projSettings.tileGrid === g
                            ? 'bg-[#f4f4f6] text-[#111214] font-semibold'
                            : 'bg-[#22252b] text-[#f4f4f6]'
                        }`}
                      >
                        {g.replace('x', '×')}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="text-[11px] text-[#9aa0aa] block">{t('party.projGap')}</span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['none', 'tight'] as const).map((gap) => (
                      <button
                        key={gap}
                        type="button"
                        onClick={() => updateProj({ tileGap: gap })}
                        className={`min-h-[36px] rounded-md text-xs font-medium transition ${
                          projSettings.tileGap === gap
                            ? 'bg-[#f4f4f6] text-[#111214] font-semibold'
                            : 'bg-[#22252b] text-[#f4f4f6]'
                        }`}
                      >
                        {gap === 'none' ? t('party.projGapNone') : t('party.projGapSmall')}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => updateProj({ cycleTiles: !projSettings.cycleTiles })}
                  className="min-h-[38px] w-full px-3 rounded-md bg-[#22252b] text-xs font-medium flex items-center justify-between"
                >
                  <span>{t('party.projCycleTiles')}</span>
                  <span className={projSettings.cycleTiles ? 'text-[#f04438] font-semibold' : 'text-[#9aa0aa]'}>
                    {projSettings.cycleTiles ? t('settings.on') : t('settings.off')}
                  </span>
                </button>
              </div>
            )}

            {/* Overlay & Progress toggles */}
            {projSettings.mode === 'single' && (
              <div className="space-y-1.5 pt-1 border-t border-white/8">
                <button
                  type="button"
                  onClick={() => updateProj({ showOverlay: !projSettings.showOverlay })}
                  className="min-h-[38px] w-full px-3 rounded-md bg-[#22252b] text-xs font-medium flex items-center justify-between"
                >
                  <span>{t('party.projOverlay')}</span>
                  <span className={projSettings.showOverlay ? 'text-[#f04438] font-semibold' : 'text-[#9aa0aa]'}>
                    {projSettings.showOverlay ? t('settings.on') : t('settings.off')}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => updateProj({ showProgress: !projSettings.showProgress })}
                  className="min-h-[38px] w-full px-3 rounded-md bg-[#22252b] text-xs font-medium flex items-center justify-between"
                >
                  <span>{t('party.projProgress')}</span>
                  <span className={projSettings.showProgress ? 'text-[#f04438] font-semibold' : 'text-[#9aa0aa]'}>
                    {projSettings.showProgress ? t('settings.on') : t('settings.off')}
                  </span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setShowProjConfig(false);
                setSlideshowIndex(0);
                setTileOffset(0);
                setHudVisible(false);
                setProjectorActive(true);
              }}
              className="min-h-[44px] w-full rounded-lg bg-[#f04438] hover:bg-[#f95a4e] text-white font-semibold text-xs flex items-center justify-center gap-2"
            >
              <Play className="w-4 h-4 fill-current" />
              {t('party.projStart')}
            </button>
          </div>
        </div>
      )}

      {/* Full-Screen Projector Kiosk (Single / Clean No-Overlay / Tiled Wall) */}
      {projectorActive && items.length > 0 && (
        <div
          className="fixed inset-0 z-50 bg-black overflow-hidden select-none"
          onClick={() => {
            if (!effectiveOverlayVisible) revealHudTemporarily();
          }}
        >
          {/* Main Projector Media Canvas */}
          {projSettings.mode === 'tiled' ? (
            <div
              className={`w-full h-full grid ${projSettings.tileGap === 'tight' ? 'gap-1 p-1' : 'gap-0 p-0'}`}
              style={{
                gridTemplateColumns: `repeat(${gridMeta.cols}, minmax(0, 1fr))`,
                gridTemplateRows: `repeat(${gridMeta.rows}, minmax(0, 1fr))`,
              }}
            >
              {tiledItems.map(({ item, slotKey }) => (
                <div key={slotKey} className="relative w-full h-full bg-black overflow-hidden">
                  {item.gifUrl ? (
                    <img
                      src={item.gifUrl}
                      alt={item.title}
                      className={`w-full h-full ${fitClass}`}
                    />
                  ) : item.mp4Url ? (
                    <video
                      src={item.mp4Url}
                      autoPlay
                      loop
                      muted
                      playsInline
                      className={`w-full h-full ${fitClass}`}
                    />
                  ) : null}
                </div>
              ))}
            </div>
          ) : slideshowItem ? (
            <div className="w-full h-full flex items-center justify-center">
              {slideshowItem.gifUrl ? (
                <img
                  key={slideshowItem.id}
                  src={slideshowItem.gifUrl}
                  alt={slideshowItem.title}
                  className={`w-full h-full ${fitClass}`}
                />
              ) : slideshowItem.mp4Url ? (
                <video
                  key={slideshowItem.id}
                  src={slideshowItem.mp4Url}
                  autoPlay
                  loop
                  muted
                  playsInline
                  className={`w-full h-full ${fitClass}`}
                />
              ) : null}
            </div>
          ) : null}

          {/* Thin Progress Bar (optional, single mode only) */}
          {projSettings.showProgress && projSettings.mode === 'single' && (
            <div className="pointer-events-none absolute bottom-0 inset-x-0 h-[3px] bg-white/10">
              <div
                key={progressTick}
                className="h-full bg-[#f04438] origin-left"
                style={{
                  animation: `proj-progress ${Math.max(2, projSettings.secondsPerClip)}s linear forwards`,
                }}
              />
            </div>
          )}

          {/* Overlay Controls (completely hidden in Clean / Tiled until user taps screen!) */}
          {effectiveOverlayVisible && (
            <>
              <div
                className="absolute top-0 inset-x-0 p-4 pt-safe bg-gradient-to-b from-black/75 via-black/30 to-transparent flex items-center justify-between gap-3"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="min-w-0">
                  {projSettings.mode !== 'tiled' && slideshowItem ? (
                    <>
                      <div className="text-base font-bold text-white truncate">
                        {slideshowItem.title}
                      </div>
                      <div className="text-xs text-white/70 font-mono tabular-nums">
                        {slideshowItem.creator} · {(slideshowIndex % items.length) + 1} / {items.length}
                      </div>
                    </>
                  ) : (
                    <div className="text-sm font-semibold text-white">
                      {t('party.title')} · {items.length} {items.length === 1 ? t('party.clip') : t('party.clips')}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setShowProjConfig(true);
                    }}
                    className="min-h-[40px] px-3 rounded-lg bg-white/12 hover:bg-white/22 text-white text-xs font-medium flex items-center gap-1.5 backdrop-blur-md"
                  >
                    <SlidersHorizontal className="w-4 h-4" />
                    <span className="hidden sm:inline">{t('party.projSettings')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setProjectorActive(false)}
                    className="min-h-[40px] px-3.5 rounded-lg bg-white/12 hover:bg-white/22 text-white text-xs font-medium flex items-center gap-1.5 backdrop-blur-md"
                  >
                    <X className="w-4 h-4" />
                    {t('party.exit')}
                  </button>
                </div>
              </div>

              {projSettings.mode !== 'tiled' && slideshowItem && (
                <div
                  className="absolute bottom-5 left-1/2 -translate-x-1/2 flex items-center gap-3 bg-black/60 backdrop-blur-md px-3 py-2 rounded-xl border border-white/12"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSlideshowIndex((i) => (i - 1 + items.length) % items.length);
                      setProgressTick((n) => n + 1);
                      revealHudTemporarily();
                    }}
                    aria-label="Previous"
                    className="min-h-[42px] min-w-[42px] rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleLike(slideshowItem.id);
                      revealHudTemporarily();
                    }}
                    className="min-h-[42px] px-4 rounded-lg bg-white/10 hover:bg-[#f04438]/40 text-white font-mono tabular-nums text-sm flex items-center gap-1.5"
                  >
                    <Heart
                      className={`w-4 h-4 ${slideshowItem.likes > 0 ? 'fill-[#f04438] text-[#f04438]' : ''}`}
                    />
                    {slideshowItem.likes}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSlideshowIndex((i) => (i + 1) % items.length);
                      setProgressTick((n) => n + 1);
                      revealHudTemporarily();
                    }}
                    aria-label="Next"
                    className="min-h-[42px] min-w-[42px] rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* QR Share Modal */}
      {showQr && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3"
          onClick={() => setShowQr(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-[#191b1f] border border-white/12 rounded-xl p-5 space-y-3.5 text-center"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">{t('party.qrTitle')}</h3>
              <button
                type="button"
                onClick={() => setShowQr(false)}
                aria-label={t('party.projClose')}
                className="min-h-[36px] min-w-[36px] rounded-md text-[#9aa0aa] hover:text-white flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {qrDataUrl && (
              <div className="mx-auto w-52 h-52 rounded-lg overflow-hidden bg-[#f4f4f6] p-1.5">
                <img src={qrDataUrl} alt="QR" className="w-full h-full" />
              </div>
            )}

            <p className="text-[11px] font-mono text-[#9aa0aa] break-all">
              {selectedUrl || partyUrl}
            </p>

            {lanUrls.length > 0 && (
              <div className="flex flex-wrap justify-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedUrl(partyUrl)}
                  className={`min-h-[32px] px-2.5 rounded-md text-xs font-medium ${
                    (selectedUrl || partyUrl) === partyUrl
                      ? 'bg-[#f4f4f6] text-[#111214]'
                      : 'bg-[#22252b] text-[#9aa0aa]'
                  }`}
                >
                  {t('party.currentUrl')}
                </button>
                {lanUrls.slice(0, 2).map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => setSelectedUrl(u)}
                    className={`min-h-[32px] px-2.5 rounded-md text-xs font-medium ${
                      selectedUrl === u
                        ? 'bg-[#f4f4f6] text-[#111214]'
                        : 'bg-[#22252b] text-[#9aa0aa]'
                    }`}
                  >
                    {t('party.localWifi')}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={copyShareUrl}
              className="min-h-[42px] w-full rounded-lg bg-[#f04438] hover:bg-[#f95a4e] text-white font-semibold text-xs flex items-center justify-center gap-1.5"
            >
              {copiedUrl ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              {copiedUrl ? t('party.copiedLink') : t('party.copyLink')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
