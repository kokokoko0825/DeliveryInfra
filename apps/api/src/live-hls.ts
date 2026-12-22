import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { GetParameterCommand, type SSMClient } from '@aws-sdk/client-ssm';
import { LiveHlsResponseSchema } from '@delivery/shared';

const TOKEN_LIFETIME_SECONDS = 120;
let cachedKey: { name: string; key: KeyObject; expiresAt: number } | undefined;

export async function createLiveHlsUrl(
  ssm: SSMClient, parameterName: string, channelArn: string, playbackUrl: string, now: number,
): Promise<string> {
  const url = new URL(LiveHlsResponseSchema.parse({ url: playbackUrl }).url);
  if (cachedKey?.name !== parameterName || cachedKey.expiresAt <= now) {
    const { Parameter } = await ssm.send(new GetParameterCommand({ Name: parameterName, WithDecryption: true }));
    if (!Parameter?.Value || Parameter.Type !== 'SecureString') throw new Error('IVS playback signing key is unavailable');
    const key = createPrivateKey(Parameter.Value);
    if (key.asymmetricKeyDetails?.namedCurve !== 'secp384r1') throw new Error('IVS playback signing key must use P-384');
    cachedKey = { name: parameterName, key, expiresAt: now + 5 * 60_000 };
  }

  const header = Buffer.from(JSON.stringify({ alg: 'ES384', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    'aws:channel-arn': channelArn,
    exp: Math.floor(now / 1000) + TOKEN_LIFETIME_SECONDS,
  })).toString('base64url');
  const claims = `${header}.${payload}`;
  const signature = sign('sha384', Buffer.from(claims), { key: cachedKey.key, dsaEncoding: 'ieee-p1363' });
  url.searchParams.set('token', `${claims}.${signature.toString('base64url')}`);
  return url.href;
}
