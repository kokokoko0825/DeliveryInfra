import { useEffect, useRef, useState } from 'react';
import { LiveHlsResponseSchema } from '@delivery/shared';
import { PageHeader } from '@/components/app/PageHeader';
import { Button } from '@/components/ui/button';
import { LevelMeter } from '@/features/sender/components';
import { levelPercent, rms } from '@/features/sender/engine/media';
import { IvsLivePlayer } from '@/features/viewer/LiveHlsPlayer';
import { apiFetch } from '@/lib/api';
import { recordClientEvent } from '@/lib/diagnostics';

async function loadSource(signal: AbortSignal) {
  const { url } = await apiFetch('/corporate/playback', { method: 'POST', schema: LiveHlsResponseSchema, signal });
  return url;
}

function ReceiveTest() {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const audio = useRef<{ context: AudioContext; analyser: AnalyserNode; output: GainNode } | null>(null);
  const drawingChecked = useRef(false);
  const [source, setSource] = useState(false);
  const [picture, setPicture] = useState<'waiting' | 'ready' | 'blocked'>('waiting');
  const [audioReady, setAudioReady] = useState(false);
  const [listen, setListen] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [level, setLevel] = useState(0);

  useEffect(() => {
    const surface = canvas.current;
    const input = video.current;
    const context = surface?.getContext('2d');
    if (!surface || !input || !context) return undefined;
    const render = () => {
      context.fillStyle = '#171717';
      context.fillRect(0, 0, surface.width, surface.height);
      if (input.readyState >= 2 && input.videoWidth > 0 && input.videoHeight > 0) {
        if (!drawingChecked.current || source) {
          const scale = Math.min(surface.width / input.videoWidth, surface.height / input.videoHeight);
          const width = input.videoWidth * scale;
          const height = input.videoHeight * scale;
          context.drawImage(input, (surface.width - width) / 2, (surface.height - height) / 2, width, height);
        }
        if (!drawingChecked.current) {
          drawingChecked.current = true;
          try {
            // Playing a cross-origin video can succeed even if the browser blocks capture.
            context.getImageData(0, 0, 1, 1);
            setPicture('ready');
            recordClientEvent('corporate.video', '素材映像をCanvasに取り込み', { width: input.videoWidth, height: input.videoHeight });
          } catch {
            setPicture('blocked');
            recordClientEvent('corporate.video', '素材映像をCanvasから読み出せません');
          }
        }
        if (!source) context.fillRect(0, 0, surface.width, surface.height);
      }
    };
    render();
    const interval = setInterval(render, 1000 / 30);
    return () => clearInterval(interval);
  }, [source]);

  useEffect(() => {
    const graph = audio.current;
    if (!audioReady || !graph) return undefined;
    const samples = new Float32Array(graph.analyser.fftSize);
    let observedSignal = false;
    const timer = setInterval(() => {
      graph.analyser.getFloatTimeDomainData(samples);
      const next = levelPercent(rms(samples));
      setLevel(next);
      if (next > 0 && !observedSignal) {
        observedSignal = true;
        recordClientEvent('corporate.audio', '素材音声をWeb Audioに取り込み');
      }
    }, 100);
    return () => clearInterval(timer);
  }, [audioReady]);

  useEffect(() => () => {
    const graph = audio.current;
    audio.current = null;
    if (graph) void graph.context.close().catch(() => undefined);
  }, []);

  const enableAudio = async () => {
    const input = video.current;
    if (!input) return;
    let context: AudioContext | undefined;
    try {
      if (!audio.current) {
        context = new AudioContext();
        const analyser = context.createAnalyser();
        const output = context.createGain();
        output.gain.value = 0;
        context.createMediaElementSource(input).connect(analyser).connect(output).connect(context.destination);
        audio.current = { context, analyser, output };
      }
      const graph = audio.current;
      await graph.context.resume();
      if (audio.current !== graph) return;
      input.muted = false;
      setAudioReady(true);
      setAudioBlocked(false);
    } catch {
      if (!audio.current && context) void context.close().catch(() => undefined);
      setAudioBlocked(true);
    }
  };

  const switchTo = (showSource: boolean) => {
    setSource(showSource);
    recordClientEvent('corporate.switch', showSource ? '素材を番組プレビューに切り替え' : '待機画面に切り替え');
  };

  const toggleListen = () => {
    const graph = audio.current;
    if (!graph) return;
    graph.output.gain.value = listen ? 0 : 1;
    setListen(!listen);
  };

  return (
    <>
      <div className="grid gap-4 md:grid-cols-2">
        <section className="space-y-2">
          <h2 className="font-semibold">受信素材</h2>
          <IvsLivePlayer videoRef={video} loadUrl={loadSource} corporateTest />
        </section>
        <section className="space-y-2">
          <h2 className="font-semibold">番組プレビュー</h2>
          <canvas ref={canvas} width={640} height={360} aria-label={source ? '素材の番組プレビュー' : '待機画面の番組プレビュー'} className="aspect-video w-full rounded-xl border bg-neutral-900" />
          <div className="flex flex-wrap gap-2">
            <Button disabled={picture !== 'ready' || source} onClick={() => switchTo(true)}>カメラに切り替え</Button>
            <Button variant="outline" disabled={!source} onClick={() => switchTo(false)}>待機画面に切り替え</Button>
          </div>
          {picture === 'blocked' && <p role="alert" className="text-sm">受信映像を番組に取り込めませんでした。ブラウザの診断データを確認してください。</p>}
        </section>
      </div>
      <section className="space-y-3">
        {audioReady ? (
          <>
            <LevelMeter label="受信音声レベル" value={level} />
            <Button variant="outline" aria-pressed={listen} onClick={toggleListen}>{listen ? '音を止める' : '音を聞く'}</Button>
          </>
        ) : <Button variant="outline" disabled={picture === 'waiting'} onClick={() => void enableAudio()}>音声レベルを確認</Button>}
        {audioBlocked && <p role="alert" className="text-sm">音声レベルを取得できませんでした。もう一度お試しください。</p>}
      </section>
    </>
  );
}

export default function CorporateReceivePage() {
  const [receiving, setReceiving] = useState(false);
  return (
    <main className="space-y-5">
      <PageHeader title="素材の受信" description="別端末でカメラ・マイクを送信してから、会社PCで受信を開始してください。番組プレビューはこの端末内に表示されます。"
        actions={<Button onClick={() => setReceiving(!receiving)}>{receiving ? '受信を停止' : 'HLSで受信を開始'}</Button>} />
      {receiving && <ReceiveTest />}
    </main>
  );
}
