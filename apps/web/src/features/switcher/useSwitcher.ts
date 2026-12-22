import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type RefObject } from 'react';
import type { BroadcastSource, StageName } from '@delivery/shared';
import { createManagedSession, type ManagedSession, type ManagedStatus } from '@/lib/ivs/managedSession';
import { createSwitcherTokens, releaseDevice, requestBroadcastPublisher, requestStageTokens, sendHeartbeat, tokenFor } from '@/lib/ivs/mediaApi';
import { bitrateKbps, sumOutboundBytes, type ByteSample } from '@/lib/ivs/stats';
import { holdWakeLock } from '@/lib/ivs/wakeLock';
import { composeFrame } from './engine/compose';
import { PROGRAM_FPS, PROGRAM_SIZE } from './engine/layout';
import { channelOf, gainOf, initialMixerState, micChannel, mixerReducer, type ChannelId } from './engine/mixer';
import { remoteReducer, routeMedia, type ReceiveStage, type RemoteState } from './engine/remote';
import { cameraSource, STANDBY, type SourceId } from './engine/scene';
import { healthOf, sameHealth, type SourceHealth } from './engine/sources';
import { initialSwitcherState, switcherReducer } from './engine/state';
import { transitionProgress } from './engine/transition';
import { createAudioGraph, type AudioGraph } from './media/audioGraph';
import { createDefaultStandby, drawFrame, type Drawable } from './media/compositor';
import { startFrameClock } from './media/frameClock';
import { createVideoRegistry } from './media/videoRegistry';
import { ApiError } from '@/lib/api';
import { recordClientDiagnostic } from '@/lib/diagnostics';

export const HEALTH_INTERVAL_MS = 500;
export const BITRATE_INTERVAL_MS = 2000;
export const BROADCAST_VIDEO = { maxVideoBitrateKbps: 2500, maxFramerate: PROGRAM_FPS } as const;
export const BROADCAST_AUDIO = { maxAudioBitrateKbps: 128, stereo: true } as const;

export type StageStatuses = Record<StageName, ManagedStatus>;
export type Levels = { channels: Map<ChannelId, number>; master: number };

/**
 * スイッチング画面の中核。制作用・スライド用ステージを受信し、Canvas 合成 + WebAudio ミックスを配信用ステージへ送る。
 * 判断は engine/ の純粋関数に任せ、ここは配線だけを行う。
 */
export const HLS_CAMERA = cameraSource('CAM1');
export const HLS_MIC = 'カメラ・マイク';
const HLS_CHANNEL = micChannel(HLS_MIC);

export function useSwitcher({ hlsVideo, sourceReady = false, protectPublisher = false }: {
  hlsVideo?: RefObject<HTMLVideoElement | null>;
  sourceReady?: boolean;
  protectPublisher?: boolean;
} = {}) {
  const mode: BroadcastSource = hlsVideo ? 'hls' : 'webrtc';
  const [switcher, dispatch] = useReducer(switcherReducer, initialSwitcherState);
  const [mixer, mixerDispatch] = useReducer(mixerReducer, initialMixerState);
  const [remote, remoteDispatch] = useReducer(remoteReducer<MediaStreamTrack>, { entries: [] } satisfies RemoteState<MediaStreamTrack>);
  const routed = useMemo(() => routeMedia(remote), [remote]);
  const [sourceAudioReady, setSourceAudioReady] = useState(false);
  const [sourceAudioError, setSourceAudioError] = useState(false);
  const [running, setRunning] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [statuses, setStatuses] = useState<StageStatuses>({ production: 'idle', slide: 'idle', broadcast: 'idle' });
  const [health, setHealth] = useState<Map<SourceId, SourceHealth>>(new Map());
  const [bitrate, setBitrate] = useState<number | null>(null);
  const [standbyImage, setStandbyImage] = useState<Drawable | null>(null);

  const registry = useMemo(() => createVideoRegistry(), []);
  const switcherToken = useMemo(() => createSwitcherTokens(() => requestStageTokens('switcher')), []);
  const graph = useRef<AudioGraph | null>(null);
  const sessions = useRef<Partial<Record<StageName, ManagedSession>>>({});
  const publisherId = useRef<string | undefined>(undefined);
  const programHeartbeat = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const releasePublisher = useCallback(async () => {
    clearInterval(programHeartbeat.current);
    programHeartbeat.current = undefined;
    const id = publisherId.current;
    publisherId.current = undefined;
    if (id) await releaseDevice(id).catch(() => undefined);
  }, []);
  const programTrack = useRef<MediaStreamTrack | null>(null);
  const programCanvas = useRef<HTMLCanvasElement | null>(null);
  const previewCanvas = useRef<HTMLCanvasElement | null>(null);
  const latest = useRef(switcher);
  latest.current = switcher;
  const standby = useRef<Drawable | null>(null);
  standby.current = standbyImage;
  const hlsReady = useRef(sourceReady);
  hlsReady.current = sourceReady;

  useEffect(() => {
    if (!running || !hlsVideo) return;
    const element = sourceReady ? hlsVideo.current : null;
    try {
      graph.current?.setChannelElement(HLS_CHANNEL, element);
      if (element) element.muted = false;
      setSourceAudioReady(Boolean(element && graph.current?.track));
      setSourceAudioError(false);
    } catch (error) {
      setSourceAudioReady(false);
      setSourceAudioError(true);
      recordClientDiagnostic(error, 'corporate.audio.attach');
    }
  }, [hlsVideo, running, sourceReady]);

  const setStatus = useCallback((stage: StageName, status: ManagedStatus) => setStatuses((current) => ({ ...current, [stage]: status })), []);

  // 受信トラック → 合成用 <video> / ミキサーのチャンネル
  useEffect(() => {
    for (const source of registry.sources()) if (!routed.video.has(source)) registry.set(source, null);
    for (const [source, track] of routed.video) registry.set(source, track);
  }, [registry, routed.video]);
  useEffect(() => {
    const audio = graph.current;
    if (!audio) return;
    for (const [id, track] of routed.audio) audio.setChannelTrack(id, track);
  }, [routed.audio, running]);
  const previousChannels = useRef<Set<ChannelId>>(new Set());
  useEffect(() => {
    const audio = graph.current;
    if (!audio) return;
    for (const id of previousChannels.current) if (!routed.audio.has(id)) audio.setChannelTrack(id, null);
    previousChannels.current = new Set(routed.audio.keys());
  }, [routed.audio, running]);
  useEffect(() => {
    const audio = graph.current;
    if (!audio) return;
    for (const id of routed.audio.keys()) audio.setGain(id, gainOf(channelOf(mixer, id)));
    if (hlsVideo) audio.setGain(HLS_CHANNEL, gainOf(channelOf(mixer, HLS_CHANNEL)));
    audio.setMasterGain(gainOf(mixer.master));
  }, [hlsVideo, mixer, routed.audio, running]);

  // 合成ループ（Worker タイマー駆動。背面タブでも止まらない）
  useEffect(() => {
    if (!running) return undefined;
    const program = programCanvas.current?.getContext('2d') ?? null;
    const preview = previewCanvas.current?.getContext('2d') ?? null;
    const resolve = (source: SourceId) => {
      if (source === STANDBY) return standby.current;
      if (hlsVideo && source === HLS_CAMERA) return hlsReady.current ? hlsVideo.current ?? standby.current : standby.current;
      return registry.element(source);
    };
    let frame = 0;
    return startFrameClock(PROGRAM_FPS, () => {
      const now = performance.now();
      const state = latest.current;
      if (state.active && transitionProgress(state.active.startedAt, state.active.durationMs, now) >= 1) dispatch({ type: 'TICK', now });
      if (program) drawFrame(program, composeFrame(state.program, state.active, now), resolve, PROGRAM_SIZE);
      frame += 1;
      // プレビューは半分のフレームレートで十分
      if (preview && frame % 2 === 0) drawFrame(preview, composeFrame(state.preview, null, now), resolve, PROGRAM_SIZE);
    });
  }, [hlsVideo, registry, running]);

  // 接続状態・映像途絶
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(() => {
      const now = performance.now();
      const frames = registry.sample(now);
      const next = new Map<SourceId, SourceHealth>();
      for (const [source, lastFrameAt] of frames) next.set(source, healthOf({ connected: routed.video.has(source), lastFrameAt }, now));
      // 変化がなければ再描画しない（画面全体の再描画は合成と同じメインスレッドを使うため。R3-10）
      setHealth((current) => (sameHealth(current, next) ? current : next));
    }, HEALTH_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [registry, routed.video, running]);

  /** レベルメーターの現在値。100ms ごとの読み取りはメーター側で行い、画面全体を再描画しない（R3-10）。 */
  const readLevels = useCallback((): Levels => graph.current?.levels() ?? { channels: new Map(), master: 0 }, []);

  // 送信ビットレート
  useEffect(() => {
    if (!publishing) return undefined;
    let previous: ByteSample | null = null;
    const timer = setInterval(() => {
      void sessions.current.broadcast?.getOutboundStats().then((report) => {
        const sample = report ? sumOutboundBytes(report.values()) : null;
        setBitrate(bitrateKbps(previous, sample));
        previous = sample;
      }).catch((error) => {
        if (!(error instanceof ApiError)) recordClientDiagnostic(error, 'switcher.broadcast.stats');
      });
    }, BITRATE_INTERVAL_MS);
    return () => {
      clearInterval(timer);
      setBitrate(null);
    };
  }, [publishing]);

  useEffect(() => (running ? holdWakeLock() : undefined), [running]);

  const receive = useCallback((stage: ReceiveStage) => createManagedSession({
    fetchToken: () => switcherToken(stage),
    publish: false,
    subscribe: true,
    onStatus: (status) => setStatus(stage, status),
    onReset: () => remoteDispatch({ type: 'RESET', stage }),
    handlers: {
      onStreamsAdded: (participant, tracks) => remoteDispatch({ type: 'STREAMS_ADDED', stage, participant, tracks }),
      onStreamsRemoved: (participant, tracks) => remoteDispatch({ type: 'STREAMS_REMOVED', participantId: participant.id, tracks }),
      onParticipantLeft: (participant) => remoteDispatch({ type: 'LEFT', participantId: participant.id }),
    },
  }), [setStatus, switcherToken]);

  /** 起動: 音声の再生許可が要るため、ボタン操作から呼ぶ。 */
  const start = useCallback(async () => {
    if (running) return;
    graph.current ??= createAudioGraph();
    await graph.current.resume();
    if (!standby.current) setStandbyImage(createDefaultStandby(PROGRAM_SIZE));
    setRunning(true);
    if (hlsVideo) return;
    const production = receive('production');
    const slide = receive('slide');
    sessions.current.production = production;
    sessions.current.slide = slide;
    // 失敗しても再接続は予約される
    await Promise.allSettled([production.start(), slide.start()]);
  }, [hlsVideo, receive, running]);

  const stopPublishing = useCallback(() => {
    sessions.current.broadcast?.stop();
    delete sessions.current.broadcast;
    programTrack.current?.stop();
    programTrack.current = null;
    setPublishing(false);
    void releasePublisher();
  }, [releasePublisher]);

  /**
   * 番組（合成映像 + ミックス音声）を配信用ステージへ送り始める。
   * resume: 配信中に画面を開き直したときの再開。失敗しても送信をやめず、managed session のバックオフ再接続に任せる（R3-04）。
   */
  const startPublishing = useCallback(async ({ resume = false }: { resume?: boolean } = {}) => {
    // 再開を試行中（再接続待ちを含む）なら重ねて始めない
    if (resume && sessions.current.broadcast) return publisherId.current;
    const canvas = programCanvas.current;
    const audio = graph.current?.track ?? null;
    if (!canvas || typeof canvas.captureStream !== 'function') throw new Error('このブラウザは番組映像の送信に対応していません');
    sessions.current.broadcast?.stop();
    programTrack.current?.stop();
    const video = canvas.captureStream(PROGRAM_FPS).getVideoTracks()[0] ?? null;
    programTrack.current = video;
    if (!video) throw new Error('番組映像を取得できませんでした');
    const tracks = [{ track: video, config: BROADCAST_VIDEO }, ...(audio ? [{ track: audio, config: BROADCAST_AUDIO }] : [])];
    const broadcast = createManagedSession({
      fetchToken: async () => {
        if (!protectPublisher) return switcherToken('broadcast');
        await releasePublisher();
        if (sessions.current.broadcast !== broadcast) return '';
        const response = await requestBroadcastPublisher(mode);
        if (sessions.current.broadcast !== broadcast) {
          void releaseDevice(response.deviceId).catch(() => undefined);
          return '';
        }
        const id = response.deviceId;
        publisherId.current = id;
        programHeartbeat.current = setInterval(() => {
          void sendHeartbeat(id).catch((error: unknown) => {
            if (!(error instanceof ApiError) || publisherId.current !== id) return;
            if (error.status === 404) broadcast.restart();
            if (error.status === 401 || error.status === 403) stopPublishing();
          });
        }, 15_000);
        return tokenFor(response, 'broadcast');
      }, publish: true, subscribe: false, tracks,
      onEnded: () => { if (sessions.current.broadcast === broadcast) stopPublishing(); },
      onStatus: (status) => {
        setStatus('broadcast', status);
        // 再開の再試行が後から成功した場合も送信中にする
        if (status === 'connected' && sessions.current.broadcast === broadcast) setPublishing(true);
      },
    });
    sessions.current.broadcast = broadcast;
    try {
      await broadcast.start();
      // 接続待ちの間に送信を止めていたら送信中にしない
      if (sessions.current.broadcast !== broadcast) throw new Error('番組送信が停止されました');
      setPublishing(true);
      return publisherId.current;
    } catch (error) {
      if (!resume) stopPublishing();
      if (resume && !(error instanceof ApiError)) recordClientDiagnostic(error, 'switcher.broadcast.start', { resume: true });
      throw error;
    }
  }, [mode, protectPublisher, releasePublisher, setStatus, stopPublishing, switcherToken]);

  useEffect(() => () => {
    Object.values(sessions.current).forEach((session) => session?.stop());
    sessions.current = {};
    void releasePublisher();
    programTrack.current?.stop();
    registry.dispose();
    graph.current?.close();
    graph.current = null;
  }, [registry, releasePublisher]);

  return {
    switcher, dispatch, mixer, mixerDispatch, routed, running, publishing, sourceAudioReady, sourceAudioError, statuses, health, readLevels, bitrate,
    standbyImage, setStandbyImage, programCanvas, previewCanvas, registry, start, startPublishing, stopPublishing,
  };
}
