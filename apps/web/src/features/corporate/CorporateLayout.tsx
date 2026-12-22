import { useAuth } from '@/features/auth/auth-context';
import { AppLayout } from '@/components/app/AppLayout';

export default function CorporateLayout() {
  const { config } = useAuth();
  return config?.corporateMode
    ? <AppLayout corporate />
    : <p role="status" className="p-6">この環境では社内モードのスイッチャーを利用できません。</p>;
}
