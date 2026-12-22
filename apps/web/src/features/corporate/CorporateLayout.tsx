import { Navigate, Outlet } from 'react-router';
import { canAccess } from '@delivery/shared';
import { useAuth } from '@/features/auth/auth-context';
import { AppLayout } from '@/components/app/AppLayout';

export default function CorporateLayout() {
  const { config } = useAuth();
  return config?.corporateMode || config?.liveHls
    ? <AppLayout corporate />
    : <p role="status" className="p-6">この環境では社内モードを利用できません。</p>;
}

export function CorporateHome() {
  const { config, me } = useAuth();
  if (config?.corporateMode && me) {
    if (canAccess(me.role, 'switcher')) return <Navigate to="receive" replace />;
    if (canAccess(me.role, 'corporateSend')) return <Navigate to="send" replace />;
  }
  return <Navigate to="watch" replace />;
}

export function CorporateEquipment() {
  const { config } = useAuth();
  return config?.corporateMode
    ? <Outlet />
    : <p role="status">この環境では社内モードの送信・スイッチングを利用できません。</p>;
}
