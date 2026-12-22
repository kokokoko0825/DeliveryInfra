import { useCallback, useRef, useState } from 'react';
import { LiveHlsResponseSchema } from '@delivery/shared';
import { Power } from 'lucide-react';
import { PageHeader } from '@/components/app/PageHeader';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { BroadcastPanel } from '@/features/switcher/components/BroadcastPanel';
import { TransitionPanel } from '@/features/switcher/components/ControlPanels';
import { MixerPanel } from '@/features/switcher/components/MixerPanel';
import { Monitors } from '@/features/switcher/components/Monitors';
import { MultiView } from '@/features/switcher/components/MultiView';
import { SwitcherComments } from '@/features/switcher/components/SwitcherComments';
import { SwitcherWorkspace } from '@/features/switcher/components/SwitcherWorkspace';
import { micChannel } from '@/features/switcher/engine/mixer';
import { STANDBY } from '@/features/switcher/engine/scene';
import { onAirSources } from '@/features/switcher/engine/state';
import { HLS_CAMERA, HLS_MIC, useSwitcher } from '@/features/switcher/useSwitcher';
import { IvsLivePlayer, type Playback } from '@/features/viewer/LiveHlsPlayer';
import { apiFetch, errorMessage } from '@/lib/api';
import { recordClientEvent } from '@/lib/diagnostics';

async function loadSource(signal: AbortSignal) {
  const { url } = await apiFetch('/corporate/playback', { method: 'POST', schema: LiveHlsResponseSchema, signal });
  return url;
}

export default function CorporateReceivePage() {
  const video = useRef<HTMLVideoElement>(null);
  const [available, setAvailable] = useState(false);
  const [inputError, setInputError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const controller = useSwitcher({ hlsVideo: video, sourceReady: available, protectPublisher: true });
  const { running, switcher, dispatch } = controller;

  const handlePlayback = useCallback((state: Playback) => {
    setAvailable(false);
    if (state !== 'playing' || !video.current) return;
    // プレイヤーで見えるだけではCanvasからの再送が許可されているとは限らない。
    const sample = document.createElement('canvas');
    sample.width = 1;
    sample.height = 1;
    try {
      const context = sample.getContext('2d');
      if (!context) throw new Error('Canvas context is unavailable');
      context.drawImage(video.current, 0, 0, 1, 1);
      context.getImageData(0, 0, 1, 1);
      setInputError(null);
      setAvailable(true);
      recordClientEvent('corporate.video', '素材映像をCanvasに取り込み');
    } catch {
      setInputError('受信映像を番組へ取り込めませんでした。');
    }
  }, []);

  const start = async () => {
    setStarting(true);
    setInputError(null);
    try { await controller.start(); }
    catch (error) { setInputError(errorMessage(error)); }
    finally { setStarting(false); }
  };

  return (
    <main className="space-y-6">
      <PageHeader title="スイッチング" description="別端末のカメラとマイクをHTTPS/HLSで受け、番組に切り替えて配信します。"
        actions={!running && <Button disabled={starting} onClick={() => void start()}><Power aria-hidden />スイッチャーを起動</Button>} />
      {controller.sourceAudioError && <p role="alert" className="text-sm text-destructive">受信音声をミキサーに取り込めませんでした。</p>}
      {inputError && <p role="alert" className="text-sm text-destructive">{inputError}</p>}
      <SwitcherWorkspace controls={
        <>
          <Monitors preview={controller.previewCanvas} program={controller.programCanvas} running={running} />
          <TransitionPanel state={switcher} dispatch={dispatch} />
          <MultiView tiles={[
            { source: available ? HLS_CAMERA : null, key: '1', label: HLS_MIC, health: available ? 'live' : 'disconnected', stream: null },
            { source: STANDBY, key: '8', label: '待機画面', health: 'live', stream: null },
          ]} preview={switcher.preview.main} onAir={onAirSources(switcher)} standbyUrl={null}
            onSelect={(source) => dispatch({ type: 'SELECT_PREVIEW', source })} />
          {running && (
            <Card>
              <CardHeader><CardTitle>受信素材</CardTitle></CardHeader>
              <CardContent className="max-w-md">
                <IvsLivePlayer videoRef={video} loadUrl={loadSource} corporateTest onPlaybackChange={handlePlayback} />
              </CardContent>
            </Card>
          )}
        </>
      } sidebar={
        <>
          <BroadcastPanel source="hls" protectedPublisher running={running} inputReady={available && controller.sourceAudioReady} publishing={controller.publishing}
            bitrate={controller.bitrate} startPublishing={controller.startPublishing} stopPublishing={controller.stopPublishing} />
          <MixerPanel state={controller.mixer} dispatch={controller.mixerDispatch} micNames={[HLS_MIC]}
            connected={new Set(controller.sourceAudioReady ? [micChannel(HLS_MIC)] : [])} readLevels={controller.readLevels} running={running} includeSlideAudio={false} />
          <SwitcherComments />
        </>
      } />
    </main>
  );
}
