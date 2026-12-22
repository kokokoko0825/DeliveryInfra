import { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { BroadcastResponseSchema, VIEWING_MODE_LABELS, ViewerCountResponseSchema } from '@delivery/shared';
import { Clock, SlidersHorizontal, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { DiagnosticExportButton } from '@/components/app/DiagnosticExportButton';
import { useAuth } from '@/features/auth/auth-context';
import { apiFetch } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import { useViewerStage } from '@/lib/viewer-stage';
import { CommentPanel, useAdminModeration } from './CommentPanel';
import { VideoPlayer } from './VideoPlayer';

const LiveHlsPlayer = lazy(() => import('./LiveHlsPlayer'));

export const fetchBroadcast = () => apiFetch('/broadcast', { schema: BroadcastResponseSchema });
const fetchStats = () => apiFetch('/broadcast/stats', { schema: ViewerCountResponseSchema });

function WaitingScreen({ ended }: { ended: boolean }) {
  return (
    <Card className="aspect-video items-center justify-center text-center">
      <CardContent className="flex flex-col items-center gap-3">
        <Clock className="size-10 text-muted-foreground" aria-hidden />
        <p className="text-lg font-semibold">{ended ? '配信は終了しました' : '配信開始までお待ちください'}</p>
        <p className="text-sm text-muted-foreground">
          {ended ? '録画はアーカイブとして公開されるまでお待ちください。' : '開始すると自動で映像が表示されます。'}
        </p>
        {ended && <Button asChild variant="outline" className="min-h-11"><Link to="/archives">アーカイブを見る</Link></Button>}
      </CardContent>
    </Card>
  );
}

function AdminTools({ live, hlsAvailable }: { live: boolean; hlsAvailable: boolean }) {
  const stats = useQuery({ queryKey: queryKeys.broadcastStats, queryFn: fetchStats, enabled: live, refetchInterval: 15_000 });
  return (
    <div className="flex flex-wrap items-center gap-3">
      {live && (
        <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
          <Users className="size-4" aria-hidden />同時視聴者数{hlsAvailable && `（${VIEWING_MODE_LABELS.webrtc}）`} {stats.data?.viewerCount ?? '—'} 人
        </span>
      )}
      <Button asChild variant="outline" className="min-h-11">
        <Link to="/admin/switcher"><SlidersHorizontal aria-hidden />スイッチング画面へ</Link>
      </Button>
    </div>
  );
}

function AdminCommentPanel() {
  return <CommentPanel className="h-[32rem] lg:h-full" moderation={useAdminModeration()} />;
}

const receptionLabel = {
  'no-track': 'トラック未到着',
  checking: '確認中',
  receiving: 'データ受信中',
  'no-data': '直近の受信データなし',
  unavailable: '受信統計を取得できません',
};

export default function WatchPage() {
  const { me } = useAuth();
  const broadcast = useQuery({ queryKey: queryKeys.broadcast, queryFn: fetchBroadcast, refetchInterval: 60_000 });
  const live = broadcast.data?.status === 'live';
  const [preferHls, setPreferHls] = useState(false);
  const broadcastId = live ? broadcast.data?.id : undefined;
  const hlsAvailable = Boolean(broadcastId && broadcast.data?.hlsAvailable);
  const usingHls = hlsAvailable && preferHls;
  const { stream, state, connection, reception } = useViewerStage(live && !usingHls);
  const isAdmin = me?.role === 'admin';

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <section className="space-y-4" aria-labelledby="watch-title">
        <div className="flex flex-wrap items-center gap-3">
          <h1 id="watch-title" className="text-2xl font-semibold tracking-tight">{broadcast.data?.title ?? '配信視聴'}</h1>
          {live && (usingHls || state === 'connected') && <Badge className="px-2 py-1">LIVE</Badge>}
          {live && !usingHls && state !== 'connected' && <Badge variant="secondary" role="status">{state === 'reconnecting' ? '再接続中…' : '接続中…'}</Badge>}
        </div>
        {isAdmin && <AdminTools live={live} hlsAvailable={hlsAvailable} />}
        {hlsAvailable && (
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="視聴モード">
            <Button size="sm" variant={usingHls ? 'outline' : 'secondary'} aria-pressed={!usingHls} onClick={() => setPreferHls(false)}>
              {VIEWING_MODE_LABELS.webrtc}
            </Button>
            <Button size="sm" variant={usingHls ? 'secondary' : 'outline'} aria-pressed={usingHls} onClick={() => setPreferHls(true)}>
              {VIEWING_MODE_LABELS.hls}
            </Button>
            <p className="basis-full text-sm text-muted-foreground">{VIEWING_MODE_LABELS.hls}は映像と音声が数秒遅れます。</p>
          </div>
        )}
        {usingHls && broadcastId ? (
          <Suspense fallback={<p role="status">{VIEWING_MODE_LABELS.hls}を準備しています…</p>}>
            <LiveHlsPlayer key={broadcastId} broadcastId={broadcastId} />
          </Suspense>
        ) : live ? <VideoPlayer stream={stream} /> : broadcast.isError && !broadcast.data ? (
          <p role="alert">配信状況を取得できませんでした。</p>
        ) : <WaitingScreen ended={broadcast.data?.status === 'ended'} />}
        {(live || broadcast.isError) && (
          <details className="space-y-2 rounded-lg border p-3 text-sm">
            <summary className="cursor-pointer font-medium">視聴の接続診断</summary>
            {live && !usingHls && (
              <p>
                {connection.phase === 'connected' ? 'IVS接続済み' :
                  `${connection.phase === 'stage' ? 'IVS接続' : '参加権限の取得'}${{
                    pending: 'を確認中', slow: 'に時間がかかっています', failed: 'に失敗しました',
                  }[connection.result]}`}
                {connection.phase === 'connected' && (
                  <> / 映像 {receptionLabel[reception.video]} / 音声 {receptionLabel[reception.audio]}</>
                )}
              </p>
            )}
            {usingHls && <p>{VIEWING_MODE_LABELS.hls}（HTTPS/HLS）</p>}
            {broadcast.isError && <p>配信状況APIの取得に失敗しました。</p>}
            <DiagnosticExportButton />
          </details>
        )}
      </section>
      {isAdmin ? <AdminCommentPanel /> : <CommentPanel className="h-[32rem] lg:h-full" />}
    </div>
  );
}
