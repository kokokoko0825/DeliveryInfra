# DeliveryInfra

スマートフォンやPCのブラウザからカメラ映像・マイク音声・スライドを送り、管理者が合成して配信できる、イベント向けの限定公開ライブ配信基盤です。ライブ配信には Amazon IVS Real-Time Streaming を使います。

**公開ページ（ステージング）** [限定公開ライブ配信](https://d9fhvrzkwxgi4.cloudfront.net/)

ライブ視聴や配信操作にはログインが必要です。利用できる機能はアカウントの権限によって異なります。

## 主な機能

- カメラ映像・マイク音声・スライド画面をブラウザから送信
- 管理者用スイッチャーで映像を切り替え、音声をミックスして配信
- ライブ視聴、リアルタイムコメント、PDF資料の閲覧
- 配信の録画、アーカイブの公開管理と再生

例えば、会場のスマートフォンから登壇者を撮影し、発表用PCからスライドを共有します。管理者はスイッチャーで映像を切り替え、視聴者はログイン後に `/watch` で番組を見られます。

## リポジトリ構成

- `apps/web` — React・Vite のWebアプリ
- `apps/api` — AWS Lambda で動く TypeScript API
- `packages/shared` — Web・APIで共有する型やバリデーション
- `infra` — AWS CDK によるインフラ定義
- `tests/integration` — 結合テスト

## 開発

Node.js 22 以上と pnpm 11.15.0 を用意し、リポジトリのルートで実行します。

```sh
pnpm install --frozen-lockfile
pnpm test
```

Webの開発サーバーは `pnpm --filter web dev` で起動します。ログインや配信まで確認するには、AWS環境に対応する `/config.json` と `/api` への接続が必要です。

## 関連ドキュメント

- [要件定義](docs/spec/requirements.md)
- [Webの構成とランタイム設定](docs/20261019-web.md)
- [AWSインフラとセットアップ](docs/20261019-infra.md)
- [ステージングへの自動デプロイ](docs/20261020-main-aws-deploy.md)
