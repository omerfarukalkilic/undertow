import { describe, expect, it } from 'vitest';
import { generateKeyPairSigner, getBase58Decoder, signBytes, type KeyPairSigner } from '@solana/kit';
import { MemoryKV } from '@/lib/store/kv';
import { buildSignInMessage, createNonce, parseSignInMessage, verifySignIn } from './siws';

const DOMAIN = 'app.example.com';
const T0 = Date.parse('2026-12-06T12:00:00.000Z');

async function sign(signer: KeyPairSigner, message: string): Promise<string> {
  const sig = await signBytes(signer.keyPair.privateKey, new TextEncoder().encode(message));
  return getBase58Decoder().decode(sig);
}

async function setup(opts: { issuedAt?: number } = {}) {
  const kv = new MemoryKV(() => T0);
  const signer = await generateKeyPairSigner();
  const nonce = await createNonce(kv);
  const message = buildSignInMessage({
    domain: DOMAIN,
    address: signer.address,
    nonce,
    issuedAt: new Date(opts.issuedAt ?? T0).toISOString(),
  });
  const signature = await sign(signer, message);
  return { kv, signer, nonce, message, signature };
}

describe('buildSignInMessage', () => {
  it('matches the template byte-for-byte', () => {
    const m = buildSignInMessage({
      domain: DOMAIN,
      address: '11111111111111111111111111111111',
      nonce: '0123456789abcdef0123456789abcdef',
      issuedAt: '2026-12-06T12:00:00.000Z',
    });
    expect(m).toBe(
      'app.example.com wants you to sign in with your Solana account:\n' +
        '11111111111111111111111111111111\n' +
        '\n' +
        'Sign in to Token Risk Agent. This request costs nothing and does not move funds.\n' +
        '\n' +
        'Nonce: 0123456789abcdef0123456789abcdef\n' +
        'Issued At: 2026-12-06T12:00:00.000Z',
    );
  });
});

describe('parseSignInMessage', () => {
  const ok = buildSignInMessage({
    domain: DOMAIN,
    address: '11111111111111111111111111111111',
    nonce: '0123456789abcdef0123456789abcdef',
    issuedAt: '2026-12-06T12:00:00.000Z',
  });

  it('roundtrips a built message', () => {
    expect(parseSignInMessage(ok)).toEqual({
      domain: DOMAIN,
      address: '11111111111111111111111111111111',
      nonce: '0123456789abcdef0123456789abcdef',
      issuedAt: '2026-12-06T12:00:00.000Z',
    });
  });

  it.each([
    ['trailing newline', ok + '\n'],
    ['leading space', ' ' + ok],
    ['CRLF', ok.replace(/\n/g, '\r\n')],
    ['extra line', ok.replace('Nonce:', 'Resources: x\nNonce:')],
    ['uppercase nonce', ok.replace('0123456789abcdef0123456789abcdef', '0123456789ABCDEF0123456789ABCDEF')],
    ['short nonce', ok.replace('0123456789abcdef0123456789abcdef', '0123456789abcdef')],
    ['non-UTC time', ok.replace('2026-12-06T12:00:00.000Z', '2026-12-06T12:00:00.000+01:00')],
    ['invalid date', ok.replace('2026-12-06T12:00:00.000Z', '2026-13-45T12:00:00.000Z')],
    ['changed statement', ok.replace('costs nothing', 'costs 1 SOL')],
  ])('rejects %s', (_, m) => {
    expect(parseSignInMessage(m)).toBeNull();
  });
});

describe('createNonce', () => {
  it('returns 32 lowercase hex chars stored with ttl 300s', async () => {
    let t = T0;
    const kv = new MemoryKV(() => t);
    const n = await createNonce(kv);
    expect(n).toMatch(/^[0-9a-f]{32}$/);
    expect(await kv.get(`nonce:${n}`)).not.toBeNull();
    t += 300_000;
    expect(await kv.get(`nonce:${n}`)).toBeNull();
  });
});

describe('verifySignIn', () => {
  it('valid signature verifies once; replay with same nonce fails', async () => {
    const { kv, signer, message, signature } = await setup();
    const input = { message, signature, address: signer.address, expectedDomain: DOMAIN, now: T0 };
    expect(await verifySignIn(kv, input)).toBe(true);
    expect(await verifySignIn(kv, input)).toBe(false);
  });

  it('address mismatch fails', async () => {
    const { kv, message, signature } = await setup();
    const other = await generateKeyPairSigner();
    expect(await verifySignIn(kv, { message, signature, address: other.address, expectedDomain: DOMAIN, now: T0 })).toBe(
      false,
    );
  });

  it('message signed by a different key fails and does not burn the nonce', async () => {
    const { kv, signer, nonce, message } = await setup();
    const other = await generateKeyPairSigner();
    const badSig = await sign(other, message);
    expect(await verifySignIn(kv, { message, signature: badSig, address: signer.address, expectedDomain: DOMAIN, now: T0 })).toBe(
      false,
    );
    expect(await kv.get(`nonce:${nonce}`)).not.toBeNull();
  });

  it('expired issuedAt fails', async () => {
    const { kv, signer, message, signature } = await setup({ issuedAt: T0 - 301_000 });
    expect(await verifySignIn(kv, { message, signature, address: signer.address, expectedDomain: DOMAIN, now: T0 })).toBe(
      false,
    );
  });

  it('issuedAt too far in the future fails', async () => {
    const { kv, signer, message, signature } = await setup({ issuedAt: T0 + 61_000 });
    expect(await verifySignIn(kv, { message, signature, address: signer.address, expectedDomain: DOMAIN, now: T0 })).toBe(
      false,
    );
  });

  it('domain mismatch fails', async () => {
    const { kv, signer, message, signature } = await setup();
    expect(
      await verifySignIn(kv, { message, signature, address: signer.address, expectedDomain: 'evil.example', now: T0 }),
    ).toBe(false);
  });

  it('tampered message fails', async () => {
    const { kv, signer, message, signature } = await setup();
    const tampered = message.replace(DOMAIN, 'app.example.co');
    expect(
      await verifySignIn(kv, { message: tampered, signature, address: signer.address, expectedDomain: 'app.example.co', now: T0 }),
    ).toBe(false);
  });

  it('unknown nonce fails even with a valid signature', async () => {
    const kv = new MemoryKV(() => T0);
    const signer = await generateKeyPairSigner();
    const message = buildSignInMessage({
      domain: DOMAIN,
      address: signer.address,
      nonce: 'ffffffffffffffffffffffffffffffff',
      issuedAt: new Date(T0).toISOString(),
    });
    const signature = await sign(signer, message);
    expect(await verifySignIn(kv, { message, signature, address: signer.address, expectedDomain: DOMAIN, now: T0 })).toBe(
      false,
    );
  });

  it('malformed signature / address never throws', async () => {
    const { kv, signer, message } = await setup();
    for (const signature of ['', '0OIl', 'abc', '1'.repeat(200)]) {
      await expect(
        verifySignIn(kv, { message, signature, address: signer.address, expectedDomain: DOMAIN, now: T0 }),
      ).resolves.toBe(false);
    }
    await expect(
      verifySignIn(kv, { message: 'x', signature: 'abc', address: 'not-an-address', expectedDomain: DOMAIN, now: T0 }),
    ).resolves.toBe(false);
  });
});
