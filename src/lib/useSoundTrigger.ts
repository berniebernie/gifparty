import { useCallback, useEffect, useRef, useState } from 'react';

export type MicStatus = 'idle' | 'starting' | 'listening' | 'cooldown' | 'error';

interface UseSoundTriggerOptions {
  active: boolean;
  armed: boolean;
  threshold: number;
  cooldownSeconds: number;
  onTrigger: () => void;
}

export interface SoundTriggerState {
  level: number;
  status: MicStatus;
  errorKey: string;
  retry: () => void;
  resumeAudio: () => void;
  bumpCooldown: (extraMs?: number) => void;
}

/**
 * Sample-accurate microphone transient detector for sharp sounds (finger snaps, claps).
 *
 * Uses continuous audio callback processing (ScriptProcessorNode routed to a muted GainNode)
 * rather than polling AnalyserNode inside requestAnimationFrame, so brief 3-10ms transients
 * like finger snaps are never lost in the gaps between display frames.
 */
export function useSoundTrigger({
  active,
  armed,
  threshold,
  cooldownSeconds,
  onTrigger,
}: UseSoundTriggerOptions): SoundTriggerState {
  const [level, setLevel] = useState(0);
  const [status, setStatus] = useState<MicStatus>('idle');
  const [errorKey, setErrorKey] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cooldownUntilRef = useRef(0);
  const armedRef = useRef(armed);
  armedRef.current = armed;
  const thresholdRef = useRef(threshold);
  thresholdRef.current = threshold;
  const cooldownSecRef = useRef(cooldownSeconds);
  cooldownSecRef.current = cooldownSeconds;
  const onTriggerRef = useRef(onTrigger);
  onTriggerRef.current = onTrigger;

  const retry = useCallback(() => {
    setRetrySeq((n) => n + 1);
  }, []);

  const resumeAudio = useCallback(() => {
    const ctx = audioCtxRef.current;
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  }, []);

  const bumpCooldown = useCallback((extraMs = 950) => {
    cooldownUntilRef.current = Math.max(
      cooldownUntilRef.current,
      performance.now() + extraMs
    );
  }, []);

  useEffect(() => {
    if (!active) {
      setLevel(0);
      setStatus('idle');
      setErrorKey('');
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus('error');
      setErrorKey('settings.micUnsupported');
      return;
    }

    let cancelled = false;
    let rafId = 0;
    let processor: ScriptProcessorNode | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let silentGain: GainNode | null = null;

    const cleanup = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      if (processor) {
        processor.onaudioprocess = null;
        try {
          processor.disconnect();
        } catch {
          // ignore
        }
        processor = null;
      }
      if (source) {
        try {
          source.disconnect();
        } catch {
          // ignore
        }
        source = null;
      }
      if (silentGain) {
        try {
          silentGain.disconnect();
        } catch {
          // ignore
        }
        silentGain = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((tr) => tr.stop());
        streamRef.current = null;
      }
      if (audioCtxRef.current) {
        const ctx = audioCtxRef.current;
        audioCtxRef.current = null;
        void ctx.close().catch(() => {});
      }
    };

    const start = async () => {
      setStatus('starting');
      setErrorKey('');
      try {
        let stream: MediaStream;
        try {
          // Request raw mic audio so browser DSP doesn't suppress short finger-snap transients
          stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
              channelCount: 1,
            },
            video: false,
          });
        } catch (err) {
          if (
            err instanceof DOMException &&
            (err.name === 'OverconstrainedError' || err.name === 'TypeError')
          ) {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
          } else {
            throw err;
          }
        }

        if (cancelled) {
          stream.getTracks().forEach((tr) => tr.stop());
          return;
        }

        streamRef.current = stream;

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }

        source = ctx.createMediaStreamSource(stream);
        // ScriptProcessorNode runs across every single audio buffer without Blob/CSP issues in iframes
        processor = ctx.createScriptProcessor(512, 1, 1);
        silentGain = ctx.createGain();
        silentGain.gain.value = 0;

        let latchedRawPeak = 0;
        let latchedUntil = 0;
        let prevSample = 0;
        let pendingFire = false;
        let lastUiAt = 0;
        let lastStatus: MicStatus = 'listening';

        processor.onaudioprocess = (event: AudioProcessingEvent) => {
          if (cancelled) return;
          const input = event.inputBuffer.getChannelData(0);

          let blockPeak = 0;
          let maxDelta = 0;

          for (let i = 0; i < input.length; i++) {
            const s = input[i];
            const a = s < 0 ? -s : s;
            if (a > blockPeak) blockPeak = a;

            // First-order derivative highlights sharp high-frequency impulses (snaps, claps, clicks)
            // while ignoring steady low-frequency room hum or gentle voice rumble.
            const d = Math.abs(s - prevSample);
            if (d > maxDelta) maxDelta = d;
            prevSample = s;
          }

          const score = Math.min(1, Math.max(blockPeak, maxDelta * 0.9));
          const now = performance.now();

          if (score >= latchedRawPeak || now > latchedUntil) {
            latchedRawPeak = Math.max(score, latchedRawPeak * 0.72);
            // Hold peak briefly so a 5ms finger snap visibly flashes on the meter bar
            if (score > 0.02) latchedUntil = now + 180;
          }

          const inCooldown = now < cooldownUntilRef.current;
          if (armedRef.current && !inCooldown && score >= thresholdRef.current && !pendingFire) {
            // Minimum 0.9s cooldown so the camera's own shutter sound doesn't re-trigger the mic
            cooldownUntilRef.current = now + Math.max(900, cooldownSecRef.current * 1000);
            pendingFire = true;
            latchedRawPeak = Math.max(latchedRawPeak, score);
            latchedUntil = now + 260;
          }
        };

        source.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(ctx.destination);

        setStatus('listening');
        cooldownUntilRef.current = performance.now() + 400;

        const uiTick = (now: number) => {
          if (cancelled) return;
          rafId = requestAnimationFrame(uiTick);

          if (pendingFire) {
            pendingFire = false;
            setLevel(latchedRawPeak);
            setStatus('cooldown');
            lastStatus = 'cooldown';
            lastUiAt = now;
            onTriggerRef.current();
            return;
          }

          const inCooldown = now < cooldownUntilRef.current;
          const nextStatus: MicStatus = inCooldown && armedRef.current ? 'cooldown' : 'listening';

          if (now > latchedUntil && latchedRawPeak > 0) {
            latchedRawPeak = latchedRawPeak < 0.005 ? 0 : latchedRawPeak * 0.82;
          }

          if (now - lastUiAt >= 45 || nextStatus !== lastStatus) {
            lastUiAt = now;
            setLevel(latchedRawPeak);
            if (nextStatus !== lastStatus) {
              lastStatus = nextStatus;
              setStatus(nextStatus);
            }
          }
        };

        rafId = requestAnimationFrame(uiTick);
      } catch (err) {
        if (cancelled) return;
        const key =
          err instanceof DOMException && err.name === 'NotAllowedError'
            ? 'settings.micBlocked'
            : err instanceof DOMException && err.name === 'NotFoundError'
              ? 'settings.micNotFound'
              : 'settings.micError';
        setStatus('error');
        setErrorKey(key);
        setLevel(0);
      }
    };

    void start();

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [active, retrySeq]);

  return { level, status, errorKey, retry, resumeAudio, bumpCooldown };
}
