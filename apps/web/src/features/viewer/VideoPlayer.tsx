import { useEffect, useRef, useState } from 'react';
import { Maximize, Minimize, Volume2, VolumeX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { recordClientEvent } from '@/lib/diagnostics';
import { Slider } from '@/components/ui/slider';

type FullscreenVideo = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void;
};

/**
 * 音量を変更できるか。iOS Safari の volume は読み取り専用で常に 1 のため、書いて読み戻して判定する（R3-07）。
 * 例: iPhone → false（音量スライダーを出さず、ミュート操作と本体の音量ボタンで調整）
 */
export function canSetVolume(): boolean {
  const probe = document.createElement('video');
  probe.volume = 0.5;
  return probe.volume === 0.5;
}

type PlaybackState = 'waiting' | 'playing' | 'blocked' | 'error';

function playVideo(video: HTMLVideoElement, onFailure: (state: PlaybackState) => void) {
  void video.play().catch((error: unknown) => {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    onFailure(error instanceof DOMException && error.name === 'NotAllowedError' ? 'blocked' : 'error');
  });
}

/** 受信したステージ映像の再生。自動再生制限のため最初はミュートで再生し、タップで音声をオンにする。 */
export function VideoPlayer({ stream }: { stream: MediaStream | null }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<FullscreenVideo>(null);
  const [playback, setPlayback] = useState<PlaybackState>('waiting');
  const [muted, setMuted] = useState(true);
  const [unlocked, setUnlocked] = useState(false);
  const [volume, setVolume] = useState(100);
  const [fullscreen, setFullscreen] = useState(false);
  const [volumeAdjustable] = useState(canSetVolume);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    setPlayback('waiting');
    video.srcObject = stream;
    let disposed = false;
    if (stream) playVideo(video, (result) => {
      if (!disposed) setPlayback(result);
    });
    return () => { disposed = true; };
  }, [stream]);

  const outputMuted = muted || volume === 0;
  useEffect(() => {
    if (stream) recordClientEvent('viewer.playback', 'ブラウザの再生状態', { state: playback, outputMuted });
  }, [stream, playback, outputMuted]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = muted;
    video.volume = volume / 100;
  }, [muted, volume]);

  useEffect(() => {
    const onChange = () =>
      setFullscreen(document.fullscreenElement === containerRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const retryPlayback = () => {
    const video = videoRef.current;
    if (!video) return;
    playVideo(video, (result) => {
      if (videoRef.current === video && video.srcObject === stream) setPlayback(result);
    });
  };

  const unlockAudio = () => {
    setUnlocked(true);
    setMuted(false);
    if (videoRef.current) videoRef.current.muted = false;
    retryPlayback();
  };

  const toggleFullscreen = () => {
    const container = containerRef.current;
    const video = videoRef.current;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
      return;
    }
    if (container?.requestFullscreen) {
      void container.requestFullscreen();
      return;
    }
    video?.webkitEnterFullscreen?.();
  };

  return (
    <div
      ref={containerRef}
      className="relative overflow-hidden rounded-xl border bg-muted"
    >
      <video
        ref={videoRef}
        className="aspect-video w-full"
        autoPlay
        playsInline
        muted={muted}
        aria-label="配信映像"
        onPlaying={() => { if (stream) setPlayback('playing'); }}
        onWaiting={() => { if (stream) setPlayback((state) => state === 'playing' ? 'waiting' : state); }}
        onError={() => { if (stream) setPlayback('error'); }}
      />
      {stream && playback !== 'playing' && (
        <div className="flex flex-wrap items-center gap-2 px-3 py-1 text-sm">
          <p role="status">{{
            waiting: 'ブラウザの再生開始を待っています',
            blocked: 'ブラウザが自動再生を制限しています',
            error: 'ブラウザで再生できませんでした',
          }[playback]}</p>
          {playback !== 'waiting' && <Button variant="outline" size="sm" onClick={retryPlayback}>再生する</Button>}
        </div>
      )}
      <div
        role="group"
        aria-label="再生コントロール"
        className="flex flex-wrap items-center gap-2 bg-card/90 px-2 py-1 text-card-foreground"
      >
        {!unlocked && (
          <Button
            variant="secondary"
            size="sm"
            className="min-h-11"
            onClick={unlockAudio}
          >
            <Volume2 aria-hidden />
            タップして音声オン
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          className="size-11"
          aria-label={muted ? 'ミュート解除' : 'ミュート'}
          aria-pressed={muted}
          onClick={() => {
            setUnlocked(true);
            setMuted((value) => !value);
          }}
        >
          {muted ? <VolumeX aria-hidden /> : <Volume2 aria-hidden />}
        </Button>
        {volumeAdjustable && (
          <Slider
            className="w-32"
            aria-label="音量"
            min={0}
            max={100}
            step={1}
            value={[volume]}
            onValueChange={([value = 0]) => {
              setVolume(value);
              if (value > 0) {
                setUnlocked(true);
                setMuted(false);
              }
            }}
          />
        )}
        <span className="ml-auto" />
        <Button
          variant="ghost"
          size="icon"
          className="size-11"
          aria-label={fullscreen ? '全画面を終了' : '全画面表示'}
          onClick={toggleFullscreen}
        >
          {fullscreen ? <Minimize aria-hidden /> : <Maximize aria-hidden />}
        </Button>
      </div>
    </div>
  );
}
