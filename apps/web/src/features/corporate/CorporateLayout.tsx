import { Link, NavLink, Outlet } from 'react-router';
import { VIEWING_MODE_LABELS } from '@delivery/shared';
import { useAuth } from '@/features/auth/auth-context';
import { Button } from '@/components/ui/button';
import { DiagnosticExportButton } from '@/components/app/DiagnosticExportButton';

export default function CorporateLayout() {
  const { config } = useAuth();
  return (
    <div className="mx-auto min-h-screen max-w-5xl space-y-6 px-4 py-6 sm:px-8">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
        <p className="text-xl font-semibold">{VIEWING_MODE_LABELS.hls}</p>
        <Button variant="outline" asChild><Link to="/watch">{VIEWING_MODE_LABELS.webrtc}へ戻る</Link></Button>
      </header>
      {config?.corporateMode ? (
        <>
          <nav aria-label="社内モードのメニュー" className="flex flex-wrap gap-2">
            <Button variant="secondary" asChild><NavLink to="receive">素材の受信</NavLink></Button>
            <Button variant="secondary" asChild><NavLink to="send">カメラ・マイク送信</NavLink></Button>
          </nav>
          <Outlet />
          <DiagnosticExportButton />
        </>
      ) : <p role="status">この環境では社内モードの素材検証を利用できません。</p>}
    </div>
  );
}
