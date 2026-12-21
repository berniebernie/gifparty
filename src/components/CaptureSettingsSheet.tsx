import {
  X,
  Volume2,
  VolumeX,
  Grid3x3,
  Hand,
  Timer,
  Repeat,
  Camera,
  Lock,
  Unlock,
  SunMedium,
  Trash2,
  Play,
  Layers,
  Mic,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import type {
  CameraControlStatus,
  OnionBlendMode,
  OnionSkinSettings,
  TriggerMode,
  TriggerSettings,
} from '../types/stopmotion';
import type { DetectorPhase } from './CameraStage';
import type { MicStatus } from '../lib/useSoundTrigger';
import { useI18n } from '../lib/i18n';

interface CaptureSettingsSheetProps {
  mode: 'onion' | 'trigger' | null;
  onClose: () => void;
  onion: OnionSkinSettings;
  onChangeOnion: (next: OnionSkinSettings) => void;
  trigger: TriggerSettings;
  onChangeTrigger: (next: TriggerSettings) => void;
  showGrid: boolean;
  onToggleGrid: () => void;
  devices: MediaDeviceInfo[];
  selectedDeviceId: string | null;
  onSelectDevice: (id: string | null) => void;
  motionLevel: number;
  detectorPhase: DetectorPhase;
  cameraControls: CameraControlStatus;
  onToggleFocusLock: () => void;
  onToggleExposureLock: () => void;
  onChangeExposureComp: (value: number) => void;
  micLevel: number;
  micStatus: MicStatus;
  micErrorKey: string;
  onRetryMic: () => void;
}

const TRIGGER_MODES: { id: TriggerMode; labelKey: string; descKey: string; icon: typeof Camera }[] = [
  { id: 'manual', labelKey: 'settings.modeManual', descKey: 'settings.modeManualDesc', icon: Camera },
  { id: 'timer', labelKey: 'settings.modeTimer', descKey: 'settings.modeTimerDesc', icon: Timer },
  { id: 'repeat', labelKey: 'settings.modeRepeat', descKey: 'settings.modeRepeatDesc', icon: Repeat },
  { id: 'motion-settle', labelKey: 'settings.modeHandsFree', descKey: 'settings.modeHandsFreeDesc', icon: Hand },
  { id: 'sound', labelKey: 'settings.modeSound', descKey: 'settings.modeSoundDesc', icon: Mic },
];

const BLEND_MODES: { id: OnionBlendMode; labelKey: string }[] = [
  { id: 'normal', labelKey: 'settings.blendFade' },
  { id: 'tint', labelKey: 'settings.blendTint' },
  { id: 'difference', labelKey: 'settings.blendDiff' },
];

export function CaptureSettingsSheet({
  mode,
  onClose,
  onion,
  onChangeOnion,
  trigger,
  onChangeTrigger,
  showGrid,
  onToggleGrid,
  devices,
  selectedDeviceId,
  onSelectDevice,
  motionLevel,
  detectorPhase,
  cameraControls,
  onToggleFocusLock,
  onToggleExposureLock,
  onChangeExposureComp,
  micLevel,
  micStatus,
  micErrorKey,
  onRetryMic,
}: CaptureSettingsSheetProps) {
  const { t } = useI18n();
  if (!mode) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end landscape:items-center landscape:justify-end bg-black/55 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full landscape:w-[340px] landscape:h-full max-h-[80dvh] landscape:max-h-full bg-[#191b1f] border-t landscape:border-t-0 landscape:border-l border-white/10 rounded-t-xl landscape:rounded-none flex flex-col overflow-hidden shadow-2xl pb-safe"
      >
        <div className="landscape:hidden w-9 h-1 rounded-full bg-white/20 mx-auto mt-2.5 shrink-0" />

        <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/8 shrink-0">
          <h2 className="text-sm font-semibold text-[#f4f4f6]">
            {mode === 'onion' ? t('settings.onionTitle') : t('settings.triggerTitle')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('party.projClose')}
            className="min-h-[38px] min-w-[38px] -mr-1.5 rounded-lg flex items-center justify-center text-[#9aa0aa] hover:text-white hover:bg-white/8"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {mode === 'onion' ? (
            <>
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#f4f4f6]">{t('settings.showOverlay')}</span>
                <button
                  type="button"
                  onClick={() => onChangeOnion({ ...onion, enabled: !onion.enabled })}
                  className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold transition ${
                    onion.enabled ? 'bg-[#f04438] text-white' : 'bg-[#22252b] text-[#9aa0aa]'
                  }`}
                >
                  {onion.enabled ? t('settings.on') : t('settings.off')}
                </button>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs text-[#9aa0aa]">
                  <span>{t('settings.opacity')}</span>
                  <span className="font-mono tabular-nums text-[#f4f4f6]">
                    {Math.round(onion.opacity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={0.9}
                  step={0.05}
                  value={onion.opacity}
                  onChange={(e) => onChangeOnion({ ...onion, opacity: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>

              <div className="space-y-1.5">
                <span className="text-xs text-[#9aa0aa] block">{t('settings.previousFrames')}</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {([1, 2, 3] as const).map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => onChangeOnion({ ...onion, framesCount: cnt })}
                      className={`min-h-[40px] rounded-lg text-xs font-mono tabular-nums transition ${
                        onion.framesCount === cnt
                          ? 'bg-[#f4f4f6] text-[#111214] font-semibold'
                          : 'bg-[#22252b] text-[#f4f4f6] hover:bg-[#2c3038]'
                      }`}
                    >
                      {cnt} {cnt === 1 ? t('settings.frame') : t('settings.frames')}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="text-xs text-[#9aa0aa] block">{t('settings.overlayStyle')}</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {BLEND_MODES.map((bm) => (
                    <button
                      key={bm.id}
                      type="button"
                      onClick={() => onChangeOnion({ ...onion, mode: bm.id })}
                      className={`min-h-[40px] rounded-lg text-xs font-medium transition ${
                        onion.mode === bm.id
                          ? 'bg-[#f4f4f6] text-[#111214] font-semibold'
                          : 'bg-[#22252b] text-[#f4f4f6] hover:bg-[#2c3038]'
                      }`}
                    >
                      {t(bm.labelKey)}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-[#9aa0aa] leading-relaxed">{t('settings.overlayHint')}</p>
              </div>

              <div className="h-px bg-white/8" />

              <button
                type="button"
                onClick={onToggleGrid}
                className={`min-h-[42px] w-full px-3 rounded-lg text-xs font-medium flex items-center justify-between transition ${
                  showGrid
                    ? 'bg-[#f4f4f6] text-[#111214]'
                    : 'bg-[#22252b] text-[#f4f4f6] hover:bg-[#2c3038]'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Grid3x3 className="w-4 h-4" />
                  {t('settings.grid')}
                </span>
                <span>{showGrid ? t('settings.on') : t('settings.off')}</span>
              </button>

              <div className="h-px bg-white/8" />

              <div className="space-y-2">
                <span className="text-xs font-medium text-[#f4f4f6] block">
                  {t('settings.cameraLocks')}
                </span>
                {cameraControls.focusSupported ||
                cameraControls.exposureSupported ||
                (cameraControls.exposureCompMin !== null &&
                  cameraControls.exposureCompMax !== null) ? (
                  <div className="space-y-2">
                    {cameraControls.focusSupported && (
                      <button
                        type="button"
                        onClick={onToggleFocusLock}
                        className={`min-h-[42px] w-full px-3 rounded-lg text-xs font-medium flex items-center justify-between transition ${
                          cameraControls.focusLocked
                            ? 'bg-amber-400 text-[#111214] font-semibold'
                            : 'bg-[#22252b] text-[#f4f4f6] hover:bg-[#2c3038]'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          {cameraControls.focusLocked ? (
                            <Lock className="w-4 h-4" />
                          ) : (
                            <Unlock className="w-4 h-4 text-[#9aa0aa]" />
                          )}
                          {t('settings.lockFocus')}
                        </span>
                        <span>
                          {cameraControls.focusLocked ? t('settings.on') : t('settings.off')}
                        </span>
                      </button>
                    )}

                    {cameraControls.exposureSupported && (
                      <button
                        type="button"
                        onClick={onToggleExposureLock}
                        className={`min-h-[42px] w-full px-3 rounded-lg text-xs font-medium flex items-center justify-between transition ${
                          cameraControls.exposureLocked
                            ? 'bg-amber-400 text-[#111214] font-semibold'
                            : 'bg-[#22252b] text-[#f4f4f6] hover:bg-[#2c3038]'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          {cameraControls.exposureLocked ? (
                            <Lock className="w-4 h-4" />
                          ) : (
                            <Unlock className="w-4 h-4 text-[#9aa0aa]" />
                          )}
                          {t('settings.lockExposure')}
                        </span>
                        <span>
                          {cameraControls.exposureLocked ? t('settings.on') : t('settings.off')}
                        </span>
                      </button>
                    )}

                    {cameraControls.exposureCompMin !== null &&
                      cameraControls.exposureCompMax !== null && (
                        <div className="space-y-1 pt-0.5">
                          <div className="flex items-center justify-between text-xs text-[#9aa0aa]">
                            <span className="flex items-center gap-1.5">
                              <SunMedium className="w-3.5 h-3.5" />
                              {t('settings.exposureComp')}
                            </span>
                            <span className="font-mono tabular-nums text-[#f4f4f6]">
                              {(cameraControls.exposureCompValue ?? 0) > 0 ? '+' : ''}
                              {(cameraControls.exposureCompValue ?? 0).toFixed(1)}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={cameraControls.exposureCompMin}
                            max={cameraControls.exposureCompMax}
                            step={cameraControls.exposureCompStep ?? 0.1}
                            value={cameraControls.exposureCompValue ?? 0}
                            onChange={(e) => onChangeExposureComp(Number(e.target.value))}
                            className="studio-slider w-full"
                          />
                        </div>
                      )}
                  </div>
                ) : (
                  <p className="text-[11px] text-[#9aa0aa] leading-relaxed bg-[#111214] border border-white/8 rounded-lg p-2.5">
                    {t('settings.locksUnsupported')}
                  </p>
                )}
              </div>

              {devices.length > 1 && (
                <div className="space-y-1.5">
                  <span className="text-xs text-[#9aa0aa] block">{t('settings.cameraLens')}</span>
                  <div className="space-y-1">
                    {devices.map((d, idx) => {
                      const active = selectedDeviceId === d.deviceId;
                      return (
                        <button
                          key={d.deviceId || idx}
                          type="button"
                          onClick={() => onSelectDevice(d.deviceId)}
                          className={`min-h-[38px] w-full px-3 rounded-lg text-left text-xs truncate transition ${
                            active
                              ? 'bg-[#f4f4f6] text-[#111214] font-semibold'
                              : 'bg-[#22252b] text-[#f4f4f6] hover:bg-[#2c3038]'
                          }`}
                        >
                          {d.label || `Camera ${idx + 1}`}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="space-y-1.5">
                {TRIGGER_MODES.map((m) => {
                  const Icon = m.icon;
                  const active = trigger.mode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onChangeTrigger({ ...trigger, mode: m.id })}
                      className={`w-full min-h-[50px] px-3 py-2 rounded-lg text-left flex items-center gap-3 transition ${
                        active
                          ? 'bg-[#f04438]/16 ring-1 ring-[#f04438]/60 text-[#f4f4f6]'
                          : 'bg-[#22252b] text-[#f4f4f6] hover:bg-[#2c3038]'
                      }`}
                    >
                      <div
                        className={`w-8 h-8 rounded-md flex items-center justify-center shrink-0 ${
                          active ? 'bg-[#f04438] text-white' : 'bg-white/6 text-[#9aa0aa]'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold">{t(m.labelKey)}</div>
                        <div className="text-[11px] text-[#9aa0aa] leading-snug">{t(m.descKey)}</div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {(trigger.mode === 'timer' || trigger.mode === 'repeat') && (
                <div className="space-y-1.5 pt-0.5">
                  <div className="flex items-center justify-between text-xs text-[#9aa0aa]">
                    <span>
                      {trigger.mode === 'timer'
                        ? t('settings.countdownDelay')
                        : t('settings.shotInterval')}
                    </span>
                    <span className="font-mono tabular-nums text-[#f4f4f6]">
                      {trigger.timerSeconds}s
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1">
                    {[1, 2, 3, 5, 10].map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => onChangeTrigger({ ...trigger, timerSeconds: sec })}
                        className={`min-h-[38px] rounded-md font-mono tabular-nums text-xs transition ${
                          trigger.timerSeconds === sec
                            ? 'bg-[#f4f4f6] text-[#111214] font-semibold'
                            : 'bg-[#22252b] text-[#f4f4f6]'
                        }`}
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {trigger.mode === 'motion-settle' && (
                <div className="space-y-3 pt-0.5">
                  <div className="space-y-1.5 p-2.5 rounded-lg bg-[#111214] border border-white/8">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#9aa0aa]">
                        {t('settings.liveMotion')}{' '}
                        <span className="font-mono tabular-nums text-[#f4f4f6]">
                          ({Math.round(motionLevel * 100)}%)
                        </span>
                      </span>
                      <span className="font-mono tabular-nums text-[#f4f4f6]">
                        {detectorPhase === 'idle'
                          ? t('settings.standby')
                          : detectorPhase === 'watching'
                            ? t('capture.watching')
                            : detectorPhase === 'moving'
                              ? t('capture.moving')
                              : detectorPhase === 'settling'
                                ? t('capture.holdStill')
                                : t('settings.captured')}
                      </span>
                    </div>
                    <div className="relative h-2.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className={`h-full transition-[width] duration-100 ${
                          motionLevel >= trigger.motionThreshold ? 'bg-amber-400' : 'bg-[#f4f4f6]/75'
                        }`}
                        style={{ width: `${Math.min(100, Math.round((motionLevel / 0.4) * 100))}%` }}
                      />
                      <div
                        className="absolute inset-y-0 w-0.5 bg-[#f04438]"
                        style={{
                          left: `${Math.min(98, Math.round((trigger.motionThreshold / 0.4) * 100))}%`,
                        }}
                      />
                    </div>
                    <p className="text-[11px] text-[#9aa0aa] leading-snug pt-0.5">
                      {t('settings.armHint')}
                    </p>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs text-[#9aa0aa]">
                      <span>{t('settings.triggerSensitivity')}</span>
                      <span className="font-mono tabular-nums text-[#f4f4f6]">
                        {Math.round(trigger.motionThreshold * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.02}
                      max={0.35}
                      step={0.01}
                      value={trigger.motionThreshold}
                      onChange={(e) =>
                        onChangeTrigger({ ...trigger, motionThreshold: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs text-[#9aa0aa]">
                      <span>{t('settings.holdStillBeforeSnap')}</span>
                      <span className="font-mono tabular-nums text-[#f4f4f6]">
                        {trigger.settleSeconds.toFixed(1)}s
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.4}
                      max={2.5}
                      step={0.1}
                      value={trigger.settleSeconds}
                      onChange={(e) =>
                        onChangeTrigger({ ...trigger, settleSeconds: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs text-[#9aa0aa]">
                      <span>{t('settings.cooldownAfterSnap')}</span>
                      <span className="font-mono tabular-nums text-[#f4f4f6]">
                        {trigger.cooldownSeconds.toFixed(1)}s
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.6}
                      max={5}
                      step={0.2}
                      value={trigger.cooldownSeconds}
                      onChange={(e) =>
                        onChangeTrigger({ ...trigger, cooldownSeconds: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      onChangeTrigger({ ...trigger, centerZoneOnly: !trigger.centerZoneOnly })
                    }
                    className={`min-h-[40px] w-full px-3 rounded-lg text-xs font-medium flex items-center justify-between transition ${
                      trigger.centerZoneOnly
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
                        : 'bg-[#22252b] text-[#f4f4f6]'
                    }`}
                  >
                    <span>{t('settings.centerZoneOnly')}</span>
                    <span>{trigger.centerZoneOnly ? t('settings.on') : t('settings.off')}</span>
                  </button>
                </div>
              )}

              {trigger.mode === 'sound' && (
                <div className="space-y-3 pt-0.5">
                  {micStatus === 'error' ? (
                    <div className="space-y-2 p-2.5 rounded-lg bg-[#f04438]/12 border border-[#f04438]/30 text-xs text-[#fca5a5]">
                      <div className="flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span className="leading-snug">
                          {micErrorKey ? t(micErrorKey) : t('settings.micError')}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={onRetryMic}
                        className="min-h-[36px] w-full rounded-md bg-[#f4f4f6] text-[#111214] font-semibold text-xs flex items-center justify-center gap-1.5"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        {t('settings.micStart')}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-1.5 p-2.5 rounded-lg bg-[#111214] border border-white/8">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[#9aa0aa] flex items-center gap-1.5">
                          <Mic className="w-3.5 h-3.5" />
                          {t('settings.liveSound')}{' '}
                          <span className="font-mono tabular-nums text-[#f4f4f6]">
                            ({Math.round(micLevel * 100)}%)
                          </span>
                        </span>
                        <span className="font-mono tabular-nums text-[#f4f4f6]">
                          {micStatus === 'starting'
                            ? '…'
                            : micStatus === 'cooldown'
                              ? t('settings.captured')
                              : t('capture.listening')}
                        </span>
                      </div>
                      <div className="relative h-2.5 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className={`h-full transition-[width] duration-75 ${
                            micLevel >= trigger.soundThreshold ? 'bg-amber-400' : 'bg-[#f4f4f6]/75'
                          }`}
                          style={{ width: `${Math.min(100, Math.round(micLevel * 100))}%` }}
                        />
                        <div
                          className="absolute inset-y-0 w-0.5 bg-[#f04438]"
                          style={{
                            left: `${Math.min(98, Math.round(trigger.soundThreshold * 100))}%`,
                          }}
                        />
                      </div>
                      <p className="text-[11px] text-[#9aa0aa] leading-snug pt-0.5">
                        {t('settings.soundHint')}
                      </p>
                    </div>
                  )}

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs text-[#9aa0aa]">
                      <span>{t('settings.soundSensitivity')}</span>
                      <span className="font-mono tabular-nums text-[#f4f4f6]">
                        {Math.round(trigger.soundThreshold * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.03}
                      max={0.95}
                      step={0.01}
                      value={trigger.soundThreshold}
                      onChange={(e) =>
                        onChangeTrigger({ ...trigger, soundThreshold: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs text-[#9aa0aa]">
                      <span>{t('settings.delayAfterSound')}</span>
                      <span className="font-mono tabular-nums text-[#f4f4f6]">
                        {trigger.soundDelaySeconds.toFixed(1)}s
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={2}
                      step={0.1}
                      value={trigger.soundDelaySeconds}
                      onChange={(e) =>
                        onChangeTrigger({ ...trigger, soundDelaySeconds: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs text-[#9aa0aa]">
                      <span>{t('settings.cooldownAfterSnap')}</span>
                      <span className="font-mono tabular-nums text-[#f4f4f6]">
                        {trigger.cooldownSeconds.toFixed(1)}s
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.6}
                      max={5}
                      step={0.2}
                      value={trigger.cooldownSeconds}
                      onChange={(e) =>
                        onChangeTrigger({ ...trigger, cooldownSeconds: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                </div>
              )}

              <div className="h-px bg-white/8" />

              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#f4f4f6]">
                    {t('settings.cornerTitle')}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeTrigger({
                        ...trigger,
                        cornerControlEnabled: !trigger.cornerControlEnabled,
                      })
                    }
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition shrink-0 ${
                      trigger.cornerControlEnabled
                        ? 'bg-amber-400 text-[#111214]'
                        : 'bg-[#22252b] text-[#9aa0aa]'
                    }`}
                  >
                    {trigger.cornerControlEnabled ? t('settings.on') : t('settings.off')}
                  </button>
                </div>

                <p className="text-[11px] text-[#9aa0aa] leading-relaxed">
                  {t('settings.cornerDesc')}
                </p>

                <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                  <div className="p-2 rounded-md bg-[#111214] border border-white/8 flex items-start gap-1.5 text-[#d6d9df]">
                    <Camera className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                    <span className="leading-snug">{t('settings.cornerTL')}</span>
                  </div>
                  <div className="p-2 rounded-md bg-[#111214] border border-white/8 flex items-start gap-1.5 text-[#d6d9df]">
                    <Trash2 className="w-3.5 h-3.5 text-[#f04438] shrink-0 mt-0.5" />
                    <span className="leading-snug">{t('settings.cornerTR')}</span>
                  </div>
                  <div className="p-2 rounded-md bg-[#111214] border border-white/8 flex items-start gap-1.5 text-[#d6d9df]">
                    <Play className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                    <span className="leading-snug">{t('settings.cornerBL')}</span>
                  </div>
                  <div className="p-2 rounded-md bg-[#111214] border border-white/8 flex items-start gap-1.5 text-[#d6d9df]">
                    <Layers className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
                    <span className="leading-snug">{t('settings.cornerBR')}</span>
                  </div>
                </div>

                {trigger.cornerControlEnabled && (
                  <div className="space-y-1 pt-0.5">
                    <div className="flex items-center justify-between text-xs text-[#9aa0aa]">
                      <span>{t('settings.cornerSensitivity')}</span>
                      <span className="font-mono tabular-nums text-[#f4f4f6]">
                        {Math.round(trigger.cornerThreshold * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={0.38}
                      step={0.01}
                      value={trigger.cornerThreshold}
                      onChange={(e) =>
                        onChangeTrigger({ ...trigger, cornerThreshold: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                )}
              </div>

              <div className="h-px bg-white/8" />

              <button
                type="button"
                onClick={() =>
                  onChangeTrigger({ ...trigger, soundEnabled: !trigger.soundEnabled })
                }
                className="min-h-[42px] w-full px-3 rounded-lg bg-[#22252b] text-[#f4f4f6] text-xs font-medium flex items-center justify-between"
              >
                <span className="flex items-center gap-2">
                  {trigger.soundEnabled ? (
                    <Volume2 className="w-4 h-4" />
                  ) : (
                    <VolumeX className="w-4 h-4 text-[#9aa0aa]" />
                  )}
                  {t('settings.soundEnabled')}
                </span>
                <span className="text-[#9aa0aa]">
                  {trigger.soundEnabled ? t('settings.on') : t('settings.off')}
                </span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
