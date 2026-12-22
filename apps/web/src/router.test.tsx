import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Role } from '@delivery/shared';
import { makeAuth, makeMe, renderPage } from '@/test/render';

const page = (name: string) => ({ default: () => <p>{name}</p> });
vi.mock('./features/corporate/CorporateSendPage', () => page('検証送信ページ'));
vi.mock('./features/corporate/CorporateReceivePage', () => page('検証受信ページ'));
vi.mock('./features/viewer/WatchPage', () => page('視聴ページ'));
vi.mock('./features/sender/CameraSendPage', () => page('カメラ送信ページ'));
vi.mock('./features/sender/MicSendPage', () => page('マイク送信ページ'));
vi.mock('./features/sender/SlideSharePage', () => page('スライド共有ページ'));
vi.mock('./features/switcher/SwitcherPage', () => page('スイッチングページ'));
vi.mock('./features/admin/UsersAdminPage', () => page('ユーザー管理ページ'));
vi.mock('./features/viewer/ChatProvider', () => ({ ChatProvider: ({ children }: { children: React.ReactNode }) => children }));
const { App } = await import('./router');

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
    const config = { region: 'ap-northeast-1', userPoolId: 'pool', userPoolClientId: 'client', corporateMode: true };
    renderPage(<App />, { path: '/corporate', auth: makeAuth({ config, me: makeMe({ role: 'admin' }) }) });
    expect(await screen.findByText('検証受信ページ')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'デフォルトモードへ戻る' })).toHaveAttribute('href', '/admin/switcher');
    expect(screen.getByRole('link', { name: 'カメラ・マイク送信' })).toHaveAttribute('href', '/corporate/send');
    expect(screen.queryByRole('navigation', { name: 'メインメニュー' })).not.toBeInTheDocument();
  });

  it('opens the admin mode link in another tab to preserve the current default page', async () => {
    const config = { region: 'ap-northeast-1', userPoolId: 'pool', userPoolClientId: 'client', corporateMode: true };
    renderPage(<App />, { path: '/admin/switcher', auth: makeAuth({ config, me: makeMe({ role: 'admin' }) }) });
    const link = await screen.findByRole('link', { name: '社内モード' });
    expect(link).toHaveAttribute('href', '/corporate');
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('rejects a viewer opening a corporate route directly', async () => {
    open('/corporate/send', 'viewer');
    expect(await screen.findByRole('heading', { name: 'このページを表示する権限がありません' })).toBeInTheDocument();
  });

  it('shows not found inside the layout', async () => {
    open('/nope', 'viewer');
    expect(await screen.findByRole('heading', { name: 'ページが見つかりません' })).toBeInTheDocument();
  });
});
