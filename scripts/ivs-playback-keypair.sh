#!/usr/bin/env bash
set -euo pipefail
env_name="${1:-}"
case "$env_name" in
  stg | prod) ;;
  *) echo "usage: $0 <stg|prod>" >&2; exit 1 ;;
esac

repo="$(cd "$(dirname "$0")/.." && pwd)"
public_key="$repo/infra/keys/$env_name-ivs-playback-public.pem"
parameter="/delivery-$env_name/ivs/playback-private-key"
if [[ -e "$public_key" ]]; then
  echo "公開鍵が既に存在します。既存の鍵ペアを使用してください。" >&2
  exit 1
fi

umask 077
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
node --input-type=module - "$work" <<'JS'
import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { privateKey, publicKey } = generateKeyPairSync('ec', {
  namedCurve: 'secp384r1',
  paramEncoding: 'named',
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
writeFileSync(join(process.argv[2], 'private.pem'), privateKey, { mode: 0o600 });
writeFileSync(join(process.argv[2], 'public.pem'), publicKey);
JS
# 既存の SecureString を上書きせず、公開鍵だけリポジトリ用に保管する。
mkdir -p "$(dirname "$public_key")"
aws ssm put-parameter --region ap-northeast-1 --name "$parameter" --type SecureString --value "file://$work/private.pem" >/dev/null
cp "$work/public.pem" "$public_key"
echo "公開鍵: $public_key"
