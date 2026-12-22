import { useEffect, useState } from 'react';
import { Stage, StageConnectionState, StageEvents, SubscribeType, type StageStream, type StageStrategy } from 'amazon-ivs-web-broadcast';
import { StageTokenResponseSchema } from '@delivery/shared';
import { ApiError, apiFetch, errorMessage } from './api';
import { backoffMs } from './retry';
import { recordClientEvent } from './diagnostics';

export type ViewerState = 'idle' | 'connecting' | 'connected' | 'reconnecting';

/** 視聴者は送信せず、配信用ステージの映像と音声を受信するだけ。 */
export const viewerStrategy: StageStrategy = {
  stageStreamsToPublish: () => [],
  shouldPublishParticipant: () => false,
  shouldSubscribeToParticipant: () => SubscribeType.AUDIO_VIDEO,
};

export async function fetchViewerToken(): Promise<string> {
  const response = await apiFetch('/tokens/stage', { method: 'POST', body: { purpose: 'viewer' }, schema: StageTokenResponseSchema });
  const token = response.tokens.find((entry) => entry.stage === 'broadcast');
  if (!token) throw new Error('配信用ステージのトークンがありません');
  return token.token;
}


export type ViewerPhase = 'idle' | 'access' | 'stage' | 'connected';
type Reception = 'no-track' | 'checking' | 'receiving' | 'no-data' | 'unavailable';
const initialReception: Record<'video' | 'audio', Reception> = { video: 'no-track', audio: 'no-track' };
const checkIntervalMs = 5_000;
const slowConnectionMs = 10_000;

async function sampleReception(stream: StageStream) {
  try {
    const report = await stream.requestRTCStats();
    let bytes: number | null = null;
    let transport: string | undefined;
    let relay: string | undefined;
    report?.forEach((stat) => {
      if (stat.type === 'inbound-rtp' && (stat.kind ?? stat.mediaType) === stream.mediaStreamTrack.kind && typeof stat.bytesReceived === 'number') {
        bytes = (bytes ?? 0) + stat.bytesReceived;
      }
      if (stat.type === 'transport' && stat.selectedCandidatePairId) {
        const pair = report.get(stat.selectedCandidatePairId);
        const candidate = pair && report.get(pair.localCandidateId);
        if (candidate?.protocol === 'udp' || candidate?.protocol === 'tcp') transport = candidate.protocol;
        if (candidate?.relayProtocol === 'udp' || candidate?.relayProtocol === 'tcp' || candidate?.relayProtocol === 'tls') relay = candidate.relayProtocol;
      }
    });
    return { bytes, transport, relay };
  } catch {
    return { bytes: null };
  }
}

/** active の間だけ配信用ステージを SUBSCRIBE で受信し、切断時は自動で再接続する。 */
export function useViewerStage(active: boolean) {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [state, setState] = useState<ViewerState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [connection, setConnection] = useState<{ phase: ViewerPhase; result: 'pending' | 'slow' | 'failed' }>({ phase: 'idle', result: 'pending' });
  const [reception, setReception] = useState(initialReception);

  useEffect(() => {
    if (!active) {
      setState('idle');
      setError(null);
      setConnection({ phase: 'idle', result: 'pending' });
      return undefined;
    }
    let disposed = false;
    let attempt = 0;
    let stage: Stage | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let monitor: ReturnType<typeof setInterval> | undefined;
    const tracks = new Map<string, StageStream>();
    const publish = () => setStream(tracks.size > 0 ? new MediaStream([...tracks.values()].map((item) => item.mediaStreamTrack)) : null);
    const leave = () => {
      clearTimeout(watchdog);
      clearInterval(monitor);
      const current = stage;
      stage = null;
      current?.leave();
    };
    const observeConnection = (phase: 'access' | 'stage') => {
      clearTimeout(watchdog);
      setConnection({ phase, result: 'pending' });
      watchdog = setTimeout(() => {
        setConnection({ phase, result: 'slow' });
        recordClientEvent('viewer.connection', '接続処理が継続中', { phase, elapsedMs: slowConnectionMs });
      }, slowConnectionMs);
    };
    const scheduleReconnect = () => {
      leave();
      tracks.clear();
      publish();
      setReception(initialReception);
      setState('reconnecting');
      clearTimeout(timer);
      timer = setTimeout(() => { void join(); }, backoffMs(attempt));
      attempt += 1;
    };
    const join = async () => {
      let phase: 'access' | 'stage' = 'access';
      let current: Stage | undefined;
      observeConnection(phase);
      try {
        const token = await fetchViewerToken();
        if (disposed) return;
        recordClientEvent('viewer.connection', '参加権限を取得', { phase });
        phase = 'stage';
        observeConnection(phase);
        const joined = new Stage(token, viewerStrategy);
        current = joined;
        stage = joined;
        let previous = initialReception;
        const samples = new Map<StageStream, number>();
        let sampling = false;
        let previousRoute: string | undefined;
        const sample = async () => {
          if (sampling) return;
          sampling = true;
          const entries = await Promise.all([...tracks.values()].map(async (item) => ({ item, ...await sampleReception(item) })));
          sampling = false;
          if (stage !== joined) return;
          const next = { ...initialReception };
          for (const kind of ['video', 'audio'] as const) {
            const matching = entries.filter(({ item }) => item.mediaStreamTrack.kind === kind && tracks.get(item.mediaStreamTrack.id) === item);
            if (matching.length === 0) continue;
            if (matching.some(({ item, bytes }) => bytes !== null && samples.has(item) && bytes > samples.get(item)!)) next[kind] = 'receiving';
            else if (matching.some(({ item, bytes }) => bytes !== null && (!samples.has(item) || bytes < samples.get(item)!))) next[kind] = 'checking';
            else if (matching.some(({ bytes }) => bytes !== null)) next[kind] = 'no-data';
            else next[kind] = 'unavailable';
          }
          samples.clear();
          for (const { item, bytes } of entries) if (bytes !== null) samples.set(item, bytes);
          const transport = [...new Set(entries.flatMap((entry) => entry.transport ?? []))].sort().join(',') || undefined;
          const relay = [...new Set(entries.flatMap((entry) => entry.relay ?? []))].sort().join(',') || undefined;
          const route = `${transport ?? ''}/${relay ?? ''}`;
          if (route !== previousRoute || next.video !== previous.video || next.audio !== previous.audio) {
            recordClientEvent('viewer.reception', '映像・音声の受信を確認', { ...next, transport, relay });
            setReception(next);
            previous = next;
          }
          previousRoute = route;
        };
        joined.on(StageEvents.STAGE_CONNECTION_STATE_CHANGED, (connectionState) => {
          if (stage !== joined) return;
          if (connectionState === StageConnectionState.CONNECTED) {
            clearTimeout(watchdog);
            clearInterval(monitor);
            recordClientEvent('viewer.connection', 'IVSに接続', { phase });
            monitor = setInterval(() => { void sample(); }, checkIntervalMs);
            attempt = 0;
            setError(null);
            setConnection({ phase: 'connected', result: 'pending' });
            setState('connected');
          } else if (connectionState === StageConnectionState.ERRORED || connectionState === StageConnectionState.DISCONNECTED) {
            recordClientEvent('viewer.connection', 'IVSの接続が終了', { phase, state: connectionState });
            setConnection({ phase, result: 'failed' });
            scheduleReconnect();
          }
        });
        joined.on(StageEvents.STAGE_PARTICIPANT_PUBLISH_STATE_CHANGED, (participant, publishState) => {
          if (stage === joined && !participant.isLocal) recordClientEvent('viewer.publisher', '配信元の状態', { state: publishState });
        });
        joined.on(StageEvents.STAGE_PARTICIPANT_SUBSCRIBE_STATE_CHANGED, (participant, subscribeState) => {
          if (stage === joined && !participant.isLocal) recordClientEvent('viewer.subscription', '購読の状態', { state: subscribeState });
        });
        joined.on(StageEvents.STAGE_PARTICIPANT_STREAMS_ADDED, (_participant, streams) => {
          if (stage !== joined) return;
          streams.forEach((item) => tracks.set(item.mediaStreamTrack.id, item));
          publish();
        });
        joined.on(StageEvents.STAGE_PARTICIPANT_STREAMS_REMOVED, (_participant, streams) => {
          if (stage !== joined) return;
          streams.forEach((item) => tracks.delete(item.mediaStreamTrack.id));
          publish();
        });
        await joined.join();
      } catch (cause) {
        if (disposed || (current && stage !== current)) return;
        recordClientEvent('viewer.connection', '接続処理に失敗', { phase, status: cause instanceof ApiError ? cause.status : undefined });
        setError(errorMessage(cause));
        setConnection({ phase, result: 'failed' });
        scheduleReconnect();
      }
    };
    setState('connecting');
    void join();
    return () => {
      disposed = true;
      clearTimeout(timer);
      leave();
      setStream(null);
      setReception(initialReception);
    };
  }, [active]);

  return { stream, state, error, connection, reception };
}
