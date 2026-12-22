# HTTPS/HLSのライブ視聴

視聴ページで「社内モード」を選ぶと、同じ番組を非公開のAmazon IVS Low-Latency ChannelからHTTPS/HLSで再生する。選択中はWebRTCの視聴接続を閉じる。「デフォルトモード」を選ぶとWebRTCに戻る。会社のWindowsでWebRTCの購読だけが止まった場合に、このモードで視聴経路を切り替えられる。社内モードは再生が数秒遅れる。配信画面では社内モードが選べる配信の場合、デフォルトモードの同時視聴者数であることを明記する。

配信開始時、録画用とは独立したIVS Compositionを同じ配信用Stageに追加する。互換用Compositionの開始に失敗しても、録画と従来のライブは開始できる。互換用Compositionの停止に失敗した場合も従来の停止処理を継続し、録画終了イベントで互換用の停止を再試行する。互換用Compositionを開始できなかった配信では切り替えボタンを出さない。視聴中のエラーは画面に表示し、再試行すると新しい再生URLを取得する。再生準備では最長30秒間、配信開始直後のマニフェスト未公開に対応する。

再生URLは認証済みで視聴権限のある利用者に、対象のライブ配信IDを確認してから発行する。ES384の再生トークンは2分間有効で、署名鍵はSSM Parameter StoreのSecureStringに置く。この期限は再生の開始時に検証される。アプリの診断イベントには再生URLやトークンを含めない。 [AWSの再生トークン仕様](https://docs.aws.amazon.com/ivs/latest/LowLatencyUserGuide/private-channels-generate-tokens.html)

## 番組HLSと素材の同期

番組HLSはスイッチャーが送信した合成後の映像とミックス後の音声を視聴者に届ける。例えば、カメラAへの切り替えとマイクBのミュートをして送出した番組が、デフォルトモードと社内モードの両方で視聴できる。

現行スイッチャーの素材受信はWebRTC。受信した映像トラックをCanvasで合成し、音声トラックをWeb Audioでミックスして番組を送る。アプリ側で別端末のカメラとマイクの撮影時刻を照合して同期する処理はない。素材を個別にHLSで受信する場合は、プレーヤーごとのバッファ差で映像と音声のずれが生じないかを別途検証する。

## ステージングへの反映

1. 対象AWSアカウントを確認し、鍵を初回だけ用意する。たとえばステージングなら、認証済みのAWSプロファイルで `AWS_PROFILE=delivery-stg scripts/ivs-playback-keypair.sh stg` を実行する。秘密鍵はSSMへ、公開鍵は `infra/keys/stg-ivs-playback-public.pem` へ保存される。CDKを実行するチェックアウトでこの公開鍵を利用できる状態にする。
2. WebとAPIをビルドし、CDKでステージングへ反映する。Webだけの更新ではチャンネル、署名API、CSPが揃わない。公開鍵を配置していない環境には互換用チャンネルを作らない。
3. 反映後に新しいテスト配信を開始する。既に開始済みの配信には互換用Compositionがないため、切り替えボタンは表示されない。

## 確認方法

- 正常回線で送信とスイッチャーを固定する。例えば映像内の時計と読み上げを使い、社内Windowsの「社内モード」で映像・音声の再生開始と実際の遅延を確認する。「デフォルトモード」に戻せることも確認する。
- 社内プロキシはIVS再生用ホストへのHTTPS接続を許可する必要がある。ブラウザからの要求を調べるときは再生URLのクエリを共有しない。 [AWSの再生URL要件](https://docs.aws.amazon.com/ivs/latest/LowLatencyUserGuide/getting-started-create-channel.html)
- 未ログイン時の再生URL発行拒否、配信終了時の両Composition停止、既存の録画アーカイブ登録を確認する。互換配信分の合成とIVSチャンネルの利用にはAWSの課金が発生する。 [Amazon IVSの料金](https://aws.amazon.com/ivs/pricing/)
