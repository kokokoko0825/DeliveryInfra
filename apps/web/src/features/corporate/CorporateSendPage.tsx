import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { ConnectionStatus, ErrorNotice, SenderShell, VideoPreview } from '@/features/sender/components';
import { AUDIO_PUBLISH, CAMERA_PUBLISH, cameraConstraints, micConstraints, toPublishTracks } from '@/features/sender/engine/media';
import { canStart, classifyError, errorText, type SenderErrorKind } from '@/features/sender/engine/session';
import { useStageSender } from '@/features/sender/useStageSender';

export default function CorporateSendPage() {
  const { state, start, stop } = useStageSender('corporate');
  const [media, setMedia] = useState<MediaStream | null>(null);
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [mic, setMic] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [captureError, setCaptureError] = useState<SenderErrorKind | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const request = useRef(0);
  const busy = !canStart(state.status);
  const error = captureError ?? state.error;

  useEffect(() => () => {
    request.current += 1;
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
  }, []);

  const prepare = async () => {
    const current = ++request.current;
    setPreparing(true);
    setCaptureError(null);
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    setMedia(null);
    try {
      const { audio } = micConstraints();
      const next = await navigator.mediaDevices.getUserMedia({
        ...cameraConstraints('environment'),
        audio: { ...(typeof audio === 'object' ? audio : {}), ...(mic ? { deviceId: { exact: mic } } : {}) },
      });
      if (current !== request.current || !next.getVideoTracks().length || !next.getAudioTracks().length) {
        next.getTracks().forEach((track) => track.stop());
        if (current === request.current) setCaptureError('notFound');
        return;
      }
      stream.current = next;
      setMedia(next);
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      if (current !== request.current) return;
      setMicrophones(devices.filter((device) => device.kind === 'audioinput' && device.deviceId));
      setMic(next.getAudioTracks()[0]?.getSettings().deviceId ?? '');
    } catch (error) {
      if (current === request.current) setCaptureError(classifyError(error));
    } finally {
      if (current === request.current) setPreparing(false);
    }
  };

  const end = () => {
    stop();
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    setMedia(null);
  };

  const selectMic = (value: string) => {
    setMic(value);
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    setMedia(null);
  };

  return (
    <SenderShell title="カメラ・マイク送信" description="同じ送信端末でカメラとマイクを取得します。登壇者の近くに置くマイクは、送信端末に有線またはワイヤレス受信機で接続してください。" status={<ConnectionStatus status={state.status} />}>
      <VideoPreview stream={media} label="送信端末のカメラ映像" />
      {microphones.length > 0 && (
        <div className="space-y-2">
          <Label htmlFor="corporate-mic">使用するマイク</Label>
          <select id="corporate-mic" value={mic} onChange={(event) => selectMic(event.target.value)} disabled={busy || preparing}
            className="h-11 w-full rounded-md border bg-background px-3 text-sm">
            <option value="">既定のマイク</option>
            {microphones.map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `マイク ${index + 1}`}</option>)}
          </select>
        </div>
      )}
      {error && <ErrorNotice>{errorText(error, 'corporate')}</ErrorNotice>}
      <div className="flex flex-wrap gap-2">
        {busy ? <Button onClick={end}>送信を停止</Button> : (
          <>
            <Button variant="outline" disabled={preparing} onClick={() => void prepare()}>{preparing ? 'デバイスを準備中…' : 'カメラとマイクを準備'}</Button>
            <Button disabled={!media || preparing} onClick={() => media && void start(toPublishTracks(media.getTracks(), CAMERA_PUBLISH, AUDIO_PUBLISH))}>検証用の送信を開始</Button>
          </>
        )}
      </div>
    </SenderShell>
  );
}
