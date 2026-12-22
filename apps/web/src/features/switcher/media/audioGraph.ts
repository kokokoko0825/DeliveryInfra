/**
 * WebAudio の音声ミキサー。各チャンネル → GainNode → マスター → MediaStreamDestination（配信用の音声トラック）。
 * レベルメーターはチャンネルはフェーダー前（入力の有無を確認するため）、マスターはフェーダー後。
 */
import { readAnalyserLevel } from '@/features/sender/audioLevel';
import type { ChannelId } from '../engine/mixer';

type Channel = {
  input: MediaStreamTrack | HTMLMediaElement;
  source: AudioNode;
  gain: GainNode;
  analyser: AnalyserNode;
  sink?: HTMLAudioElement;
};

// フェーダー操作でノイズが出ないように少しだけ追従させる
const GAIN_SMOOTHING_SEC = 0.02;

export function createAudioGraph() {
  const context = new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 });
  const master = context.createGain();
  const masterAnalyser = context.createAnalyser();
  const destination = context.createMediaStreamDestination();
  master.connect(masterAnalyser).connect(destination);
  const channels = new Map<ChannelId, Channel>();
  const mediaSources = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();
  const gains = new Map<ChannelId, number>();
  const buffer = new Float32Array(1024);
  masterAnalyser.fftSize = buffer.length;

  const remove = (id: ChannelId) => {
    const channel = channels.get(id);
    if (!channel) return;
    channel.source.disconnect();
    channel.gain.disconnect();
    if (channel.sink) channel.sink.srcObject = null;
    channels.delete(id);
  };

  const connect = (id: ChannelId, input: Channel['input'], source: AudioNode, sink?: HTMLAudioElement) => {
    const analyser = context.createAnalyser();
    analyser.fftSize = buffer.length;
    const gain = context.createGain();
    gain.gain.value = gains.get(id) ?? 0;
    source.connect(analyser);
    source.connect(gain).connect(master);
    channels.set(id, { input, source, gain, analyser, ...(sink ? { sink } : {}) });
  };

  return {
    track: destination.stream.getAudioTracks()[0] ?? null,
    resume: () => context.resume(),
    setChannelTrack(id: ChannelId, track: MediaStreamTrack | null) {
      if (channels.get(id)?.input === track) return;
      remove(id);
      if (!track) return;
      const stream = new MediaStream([track]);
      // Chrome では受信音声を media 要素にも繋がないと WebAudio に流れない
      const sink = new Audio();
      sink.muted = true;
      sink.srcObject = stream;
      void sink.play().catch(() => undefined);
      connect(id, track, context.createMediaStreamSource(stream), sink);
    },
    setChannelElement(id: ChannelId, media: HTMLMediaElement | null) {
      if (channels.get(id)?.input === media) return;
      remove(id);
      if (!media) return;
      let source = mediaSources.get(media);
      if (!source) {
        source = context.createMediaElementSource(media);
        mediaSources.set(media, source);
      }
      connect(id, media, source);
    },
    setGain(id: ChannelId, value: number) {
      gains.set(id, value);
      channels.get(id)?.gain.gain.setTargetAtTime(value, context.currentTime, GAIN_SMOOTHING_SEC);
    },
    setMasterGain(value: number) {
      master.gain.setTargetAtTime(value, context.currentTime, GAIN_SMOOTHING_SEC);
    },
    levels(): { channels: Map<ChannelId, number>; master: number } {
      const result = new Map<ChannelId, number>();
      for (const [id, channel] of channels) result.set(id, readAnalyserLevel(channel.analyser, buffer));
      return { channels: result, master: readAnalyserLevel(masterAnalyser, buffer) };
    },
    close() {
      [...channels.keys()].forEach(remove);
      void context.close();
    },
  };
}
export type AudioGraph = ReturnType<typeof createAudioGraph>;
