import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Role } from '@delivery/shared';
import { makeAuth, makeMe, renderPage } from '@/test/render';

const page = (name: string) => ({ default: () => <p>{name}</p> });
vi.mock('./features/corporate/CorporateSendPage', () => page('検証送信ページ'));
vi.mock('./features/corporate/CorporateReceivePage', () => page('検証受信ページ'));
vi.mock('./features/viewer/WatchPage', () => ({
  default: ({ mode }: { mode?: string }) => <p>{mode === 'hls' ? '社内モードの視聴ページ' : '視聴ページ'}</p>,
}));
vi.mock('./features/sender/CameraSendPage', () => page('カメラ送信ページ'));
vi.mock('./features/sender/MicSendPage', () => page('マイク送信ページ'));
vi.mock('./features/sender/SlideSharePage', () => page('スライド共有ページ'));
vi.mock('./features/switcher/SwitcherPage', () => page('スイッチングページ'));
vi.mock('./features/admin/UsersAdminPage', () => page('ユーザー管理ページ'));
vi.mock('./features/viewer/ChatProvider', () => ({ ChatProvider: ({ children }: { children: React.ReactNode }) => children }));
const { App } = await import('./router');

const config = { region: 'ap-northeast-1', userPoolId: 'pool', userPoolClientId: 'client' };
const openCorporate = (path: string, role: Role) =>
  renderPage(<App />, { path, auth: makeAuth({ config: { ...config, corporateMode: true }, me: makeMe({ role }) }) });

const open = (path: string, role: Role | null, displayName: string | null = 'たなか') =>
  renderPage(<App />, { path, auth: role ? makeAuth({ me: makeMe({ role, displayName }) }) : makeAuth({ status: 'signedOut', me: null }) });

describe('App routes', () => {
  it.each([
    ['admin', '視聴ページ'], ['camera', 'カメラ送信ページ'], ['audio', 'マイク送信ページ'], ['presenter', 'スライド共有ページ'], ['viewer', '視聴ページ'],
  ] as const)('sends %s to the role home from / (F-AUTH-08)', async (role, text) => {
    open('/', role);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('requires login', async () => {
    open('/admin/users', null);
    expect(await screen.findByRole('button', { name: 'メールアドレスでログイン' })).toBeInTheDocument();
  });

  it('requires a display name before app pages', async () => {
    open('/watch', 'viewer', null);
    expect(await screen.findByRole('heading', { name: '表示名の設定' })).toBeInTheDocument();
  });

  it('shows a notice for pages outside the role', async () => {
    open('/admin/users', 'viewer');
    expect(await screen.findByRole('heading', { name: 'このページを表示する権限がありません' })).toBeInTheDocument();
    expect(screen.queryByText('ユーザー管理ページ')).not.toBeInTheDocument();
  });

  it('allows admins into admin pages', async () => {
    open('/admin/switcher', 'admin');
    expect(await screen.findByText('スイッチングページ')).toBeInTheDocument();
  });

  it('uses dedicated corporate routes and navigation for the staging admin', async () => {
    openCorporate('/corporate', 'admin');
    expect(await screen.findByText('検証受信ページ')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'デフォルトモードへ戻る' })).toHaveAttribute('href', '/admin/switcher');
    expect(screen.getByRole('link', { name: 'カメラ・マイク送信' })).toHaveAttribute('href', '/corporate/send');
    expect(screen.getByRole('link', { name: '配信視聴' })).toHaveAttribute('href', '/corporate/watch');
    expect(screen.getByRole('link', { name: '配信視聴' })).toHaveAttribute('target', '_blank');
    expect(screen.queryByRole('navigation', { name: 'メインメニュー' })).not.toBeInTheDocument();
  });

  it('opens the admin mode link in another tab to preserve the current default page', async () => {
    openCorporate('/admin/switcher', 'admin');
    const link = await screen.findByRole('link', { name: '社内モード' });
    expect(link).toHaveAttribute('href', '/corporate');
    expect(link).toHaveAttribute('target', '_blank');
  });

  it.each(['admin', 'camera', 'audio', 'presenter', 'viewer'] as const)('lets %s move from default viewing to corporate viewing', async (role) => {
    openCorporate('/watch', role);
    expect(await screen.findByText('視聴ページ')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: '社内モード' });
    expect(link).toHaveAttribute('href', '/corporate/watch');
    fireEvent.click(link);
    expect(await screen.findByText('社内モードの視聴ページ')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'デフォルトモードへ戻る' })).toHaveAttribute('href', '/watch');
  });

  it.each(['camera', 'audio'] as const)('lands %s on the corporate sender', async (role) => {
    openCorporate('/corporate', role);
    expect(await screen.findByText('検証送信ページ')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'スイッチング' })).not.toBeInTheDocument();
  });

  it.each(['presenter', 'viewer'] as const)('lands %s on the corporate watch page', async (role) => {
    openCorporate('/corporate', role);
    expect(await screen.findByText('社内モードの視聴ページ')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'カメラ・マイク送信' })).not.toBeInTheDocument();
  });

  it.each([
    ['viewer', 'send'], ['presenter', 'send'], ['viewer', 'receive'], ['camera', 'receive'], ['audio', 'receive'],
  ] as const)('rejects %s opening the corporate %s equipment route directly', async (role, path) => {
    openCorporate(`/corporate/${path}`, role);
    expect(await screen.findByRole('heading', { name: 'このページを表示する権限がありません' })).toBeInTheDocument();
  });

  it('keeps corporate viewing available in a viewing-only environment', async () => {
    renderPage(<App />, { path: '/corporate', auth: makeAuth({ config: { ...config, liveHls: true }, me: makeMe({ role: 'admin' }) }) });
    expect(await screen.findByText('社内モードの視聴ページ')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'スイッチング' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'カメラ・マイク送信' })).not.toBeInTheDocument();
  });

  it('shows not found inside the layout', async () => {
    open('/nope', 'viewer');
    expect(await screen.findByRole('heading', { name: 'ページが見つかりません' })).toBeInTheDocument();
  });
});
