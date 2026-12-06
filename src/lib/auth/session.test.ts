import { describe, expect, it } from 'vitest';
import { generateKeyPairSigner } from '@solana/kit';
import { SignJWT } from 'jose';
import { signSessionToken, verifySessionToken } from './session';

const SECRET = 'a'.repeat(32);
const enc = (s: string) => new TextEncoder().encode(s);

describe('session token', () => {
  it('session roundtrip returns wallet; tampered JWT returns null', async () => {
    const { address } = await generateKeyPairSigner();
    const token = await signSessionToken(address, SECRET);
    expect(await verifySessionToken(token, SECRET)).toBe(address);

    const [h, p, s] = token.split('.');
    const flipped = s[0] === 'A' ? 'B' + s.slice(1) : 'A' + s.slice(1);
    expect(await verifySessionToken(`${h}.${p}.${flipped}`, SECRET)).toBeNull();
    // payload swapped for another wallet, original signature kept
    const other = (await generateKeyPairSigner()).address;
    const p2 = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url').toString()), sub: other })).toString(
      'base64url',
    );
    expect(await verifySessionToken(`${h}.${p2}.${s}`, SECRET)).toBeNull();
    expect(await verifySessionToken('garbage', SECRET)).toBeNull();
  });

  it('wrong secret returns null', async () => {
    const { address } = await generateKeyPairSigner();
    const token = await signSessionToken(address, SECRET);
    expect(await verifySessionToken(token, 'b'.repeat(32))).toBeNull();
  });

  it('expires after 7 days', async () => {
    const { address } = await generateKeyPairSigner();
    const now = Date.now() - 7 * 86_400_000 - 1000;
    const token = await signSessionToken(address, SECRET, now);
    expect(await verifySessionToken(token, SECRET)).toBeNull();
  });

  it('rejects alg none and non-address sub', async () => {
    const { address } = await generateKeyPairSigner();
    const noneTok =
      Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url') +
      '.' +
      Buffer.from(JSON.stringify({ sub: address, exp: Math.floor(Date.now() / 1000) + 60 })).toString('base64url') +
      '.';
    expect(await verifySessionToken(noneTok, SECRET)).toBeNull();

    const bad = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('not-a-wallet')
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(enc(SECRET));
    expect(await verifySessionToken(bad, SECRET)).toBeNull();
  });

  it('refuses to sign with a short secret', async () => {
    const { address } = await generateKeyPairSigner();
    await expect(signSessionToken(address, 'short')).rejects.toThrow(/SESSION_SECRET/);
  });
});
