/// <reference types="vite/client" />

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { create, isPlayerSupported, PlayerEventType, PlayerState, type MediaPlayer } from 'amazon-ivs-player';
import workerUrl from 'amazon-ivs-player/dist/assets/amazon-ivs-wasmworker.min.js?url';
import wasmUrl from 'amazon-ivs-player/dist/assets/amazon-ivs-wasmworker.min.wasm?url';
import { LiveHlsResponseSchema, VIEWING_MODE_LABELS } from '@delivery/shared';
import { Button } from '@/components/ui/button';
import { ApiError, apiFetch } from '@/lib/api';
import { recordClientEvent } from '@/lib/diagnostics';

const STARTUP_LIMIT_MS = 30_000;
const STARTUP_RETRY_MS = 3_000;
export type Playback = 'loading' | 'playing' | 'blocked' | 'failed' | 'unsupported';

export default function LiveHlsPlayer({ broadcastId }: { broadcastId: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const loadUrl = useCallback(async (signal: AbortSignal) => {
    const { url } = await apiFetch(`/broadcast/hls?broadcastId=${encodeURIComponent(broadcastId)}`, {
      schema: LiveHlsResponseSchema, signal,
    });
    return url;
  }, [broadcastId]);
  return <IvsLivePlayer videoRef={videoRef} loadUrl={loadUrl} />;
}

export function IvsLivePlayer({ videoRef, loadUrl, corporateTest = false, onPlaybackChange }: {
  videoRef: RefObject<HTMLVideoElement | null>;
  loadUrl: (signal: AbortSignal) => Promise<string>;
  corporateTest?: boolean;
  onPlaybackChange?: (state: Playback) => void;
}) {
  const label = corporateTest ? '検証用HLS' : VIEWING_MODE_LABELS.hls;
  const diagnostic = corporateTest ? 'corporate.hls' : 'viewer.hls';
  const playerRef = useRef<MediaPlayer | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<Playback>('loading');
  const [sourceMissing, setSourceMissing] = useState(false);

  useEffect(() => onPlaybackChange?.(state), [onPlaybackChange, state]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return undefined;
    const controller = new AbortController();
    let player: MediaPlayer | undefined;
    let startupTimer: ReturnType<typeof setTimeout> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let started = false;
    let finished = false;
    let playbackUrl: string;
    setState('loading');
    setSourceMissing(false);

    const fail = (phase: 'access' | 'media', code?: number) => {
      if (finished) return;
      finished = true;
      controller.abort();
      clearTimeout(startupTimer);
      clearTimeout(retry);
      recordClientEvent(diagnostic, `${label}の再生に失敗`, { phase, code });
      setState('failed');
    };
    const load = () => {
      if (finished) return;
      if (player) player.load(playbackUrl);
      else video.src = playbackUrl;
    };
    const onPlaying = () => {
      if (finished) return;
      clearTimeout(startupTimer);
      clearTimeout(retry);
      if (!started) recordClientEvent(diagnostic, `${label}の再生を開始`);
      started = true;
      setState('playing');
    };
    const onBlocked = () => {
      if (finished) return;
      clearTimeout(startupTimer);
      setState('blocked');
    };
    const onMediaError = () => fail('media', video.error?.code);
    const onBuffering = () => { if (started && !finished && corporateTest) setState('loading'); };

    if (!isPlayerSupported && !video.canPlayType('application/vnd.apple.mpegurl')) {
      setState('unsupported');
      return undefined;
    }

    video.addEventListener('playing', onPlaying);
    video.addEventListener('waiting', onBuffering);
    const prepare = async () => {
      try {
        playbackUrl = await loadUrl(controller.signal);
        if (finished) return;
      } catch (error) {
        if (!finished && corporateTest && error instanceof ApiError && error.code === 'CORPORATE_SOURCE_UNAVAILABLE') setSourceMissing(true);
        fail('access');
        return;
      }

      try {
        if (isPlayerSupported) {
          player = create({ wasmWorker: new URL(workerUrl, document.baseURI).href, wasmBinary: new URL(wasmUrl, document.baseURI).href });
          playerRef.current = player;
          player.attachHTMLVideoElement(video);
          player.setMuted(video.muted);
          player.setAutoplay(true);
          player.addEventListener(PlayerState.PLAYING, onPlaying);
          player.addEventListener(PlayerEventType.PLAYBACK_BLOCKED, onBlocked);
          player.addEventListener(PlayerEventType.ERROR, ({ code }) => {
            if (finished) return;
            // チャンネルが配信直後でプレイリストをまだ公開していない場合。
            if (!started && code === 404) {
              clearTimeout(retry);
              retry = setTimeout(load, STARTUP_RETRY_MS);
            } else fail('media', code);
          });
        } else video.addEventListener('error', onMediaError);
        clearTimeout(startupTimer);
        startupTimer = setTimeout(() => fail('media'), STARTUP_LIMIT_MS);
        load();
      } catch {
        fail('media');
      }
    };
    startupTimer = setTimeout(() => fail('access'), STARTUP_LIMIT_MS);
    void prepare();

    return () => {
      finished = true;
      controller.abort();
      clearTimeout(startupTimer);
      clearTimeout(retry);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('waiting', onBuffering);
      video.removeEventListener('error', onMediaError);
      playerRef.current = null;
      player?.delete();
      video.removeAttribute('src');
      video.load();
    };
  }, [attempt, corporateTest, diagnostic, label, loadUrl, videoRef]);

  return (
    <div className="space-y-2">
      <video ref={videoRef} className="aspect-video w-full rounded-xl border bg-muted" aria-label={corporateTest ? '受信したカメラ映像' : `配信映像（${label}）`}
        controls={!corporateTest} controlsList="nodownload" muted autoPlay playsInline crossOrigin="anonymous" />
      {state === 'loading' && <p role="status" className="text-sm">{label}で映像と音声を読み込んでいます…</p>}
      {state === 'blocked' && <Button variant="outline" onClick={() => playerRef.current?.play()}>再生する</Button>}
      {state === 'unsupported' && <p role="alert" className="text-sm">このブラウザは{label}の再生に対応していません。</p>}
      {state === 'failed' && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm">{sourceMissing ? '送信端末でカメラ・マイクの送信を開始してください。' : `${label}の再生を開始または継続できませんでした。`}</p>
          <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>{label}で再試行</Button>
        </div>
      )}
    </div>
  );
}
