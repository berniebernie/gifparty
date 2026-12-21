export type StudioTab = 'capture' | 'timeline' | 'crop' | 'export';

export type RouteView = 'studio' | 'party';

export type OnionBlendMode = 'normal' | 'tint' | 'difference';

export type TriggerMode = 'manual' | 'timer' | 'repeat' | 'motion-settle' | 'sound';

export type CornerActionId = 'tl' | 'tr' | 'bl' | 'br';

export type CropPreset = 'free' | '1:1' | '4:3' | '3:4' | '16:9' | '9:16';

export type PlaybackMode = 'loop' | 'pingpong';

export type ExportResolution = 480 | 720 | 1080;

export interface StopMotionFrame {
  id: string;
  /** Compressed JPEG data URL */
  dataUrl: string;
  width: number;
  height: number;
  /** Display duration in milliseconds */
  durationMs: number;
  createdAt: number;
}

/** Normalized crop rect (0..1 relative to rotated/flipped frame) */
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FrameTransform {
  crop: CropRect;
  preset: CropPreset;
  /** Clockwise rotation in degrees: 0 | 90 | 180 | 270 */
  rotation: 0 | 90 | 180 | 270;
  flipX: boolean;
}

export interface OnionSkinSettings {
  enabled: boolean;
  /** Number of previous frames to overlay (1..3) */
  framesCount: 1 | 2 | 3;
  /** Base opacity of most recent previous frame (0.1..0.9) */
  opacity: number;
  mode: OnionBlendMode;
}

export interface TriggerSettings {
  mode: TriggerMode;
  /** Countdown seconds for single timer or interval seconds for repeat capture */
  timerSeconds: number;
  /** Normalized motion threshold 0.02..0.35 */
  motionThreshold: number;
  /** Seconds frame must stay steady after motion before snapping (motion-settle) */
  settleSeconds: number;
  /** Seconds to wait after snapping before arming again */
  cooldownSeconds: number;
  /** Only monitor center 60% of frame to ignore room edges */
  centerZoneOnly: boolean;
  /** Soft shutter sound via Web Audio API */
  soundEnabled: boolean;
  /** Enable 4-corner hands-free gesture triggers on the camera viewfinder */
  cornerControlEnabled: boolean;
  /** Sensitivity threshold for corner zones (0.04..0.40) */
  cornerThreshold: number;
  /** Peak microphone loudness threshold for sound trigger (0.05..0.95) */
  soundThreshold: number;
  /** Optional delay after sound spike before snapping (0..2s) */
  soundDelaySeconds: number;
}

export interface CameraControlStatus {
  focusSupported: boolean;
  focusLocked: boolean;
  exposureSupported: boolean;
  exposureLocked: boolean;
  exposureCompMin: number | null;
  exposureCompMax: number | null;
  exposureCompStep: number | null;
  exposureCompValue: number | null;
  whiteBalanceSupported: boolean;
  whiteBalanceLocked: boolean;
}

export interface ProjectMeta {
  title: string;
  creator: string;
  defaultFps: number;
  playbackMode: PlaybackMode;
  transform: FrameTransform;
}

export interface PartyItem {
  id: string;
  title: string;
  creator: string;
  format: 'gif' | 'mp4';
  gifUrl: string | null;
  mp4Url: string | null;
  width: number;
  height: number;
  frameCount: number;
  durationMs: number;
  likes: number;
  createdAt: number;
  sizeBytes: number;
}

export const DEFAULT_TRANSFORM: FrameTransform = {
  crop: { x: 0, y: 0, w: 1, h: 1 },
  preset: 'free',
  rotation: 0,
  flipX: false,
};

export const DEFAULT_ONION: OnionSkinSettings = {
  enabled: true,
  framesCount: 1,
  opacity: 0.42,
  mode: 'tint',
};

export const DEFAULT_TRIGGER: TriggerSettings = {
  mode: 'manual',
  timerSeconds: 3,
  motionThreshold: 0.09,
  settleSeconds: 0.9,
  cooldownSeconds: 1.5,
  centerZoneOnly: false,
  soundEnabled: true,
  cornerControlEnabled: false,
  cornerThreshold: 0.14,
  soundThreshold: 0.22,
  soundDelaySeconds: 0,
};

export const DEFAULT_CAMERA_CONTROLS: CameraControlStatus = {
  focusSupported: false,
  focusLocked: false,
  exposureSupported: false,
  exposureLocked: false,
  exposureCompMin: null,
  exposureCompMax: null,
  exposureCompStep: null,
  exposureCompValue: null,
  whiteBalanceSupported: false,
  whiteBalanceLocked: false,
};

export const DEFAULT_META: ProjectMeta = {
  title: '',
  creator: '',
  defaultFps: 8,
  playbackMode: 'loop',
  transform: DEFAULT_TRANSFORM,
};
