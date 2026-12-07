import { describe, expect, it } from 'vitest';
import { mintSide, nameFromPools, orientPoolDetails, orientTrade } from './orient';

const t = (kind: string, fromToken: string, toToken: string) => ({ kind, fromToken, toToken, volumeUsd: 10 });

describe('orientTrade', () => {
  it('labels from the mint: sent = sell, received = buy, whatever the API said', () => {
    expect(orientTrade(t('sell', 'OTHER', 'MINT'), 'MINT').kind).toBe('buy');
    expect(orientTrade(t('buy', 'MINT', 'OTHER'), 'MINT').kind).toBe('sell');
  });
  it('keeps a correct label (same object) and the label of trades that do not touch the mint', () => {
    const ok = t('sell', 'MINT', 'WSOL');
    expect(orientTrade(ok, 'MINT')).toBe(ok);
    expect(orientTrade(t('sell', 'A', 'B'), 'MINT').kind).toBe('sell');
  });
});

describe('mintSide', () => {
  it('reads the solana_<mint> relationship ids', () => {
    expect(mintSide({ baseTokenId: 'solana_MINT', quoteTokenId: 'solana_WSOL' }, 'MINT')).toBe('base');
    expect(mintSide({ baseTokenId: 'solana_OTHER', quoteTokenId: 'solana_MINT' }, 'MINT')).toBe('quote');
    expect(mintSide({ baseTokenId: null, quoteTokenId: null }, 'MINT')).toBeNull();
  });
});

describe('orientPoolDetails', () => {
  const p = (h24: number) => ({ m5: null, m15: null, m30: null, h1: null, h6: null, h24 });
  const d = { buyVolumeUsd: p(1), sellVolumeUsd: p(3), netBuyVolumeUsd: p(-2), lockedLiquidityPct: 50 };
  it('swaps buy/sell and negates net buy for a quote-side mint', () => {
    expect(orientPoolDetails(d, 'quote')).toEqual({ buyVolumeUsd: p(3), sellVolumeUsd: p(1), netBuyVolumeUsd: { ...p(2), m5: null }, lockedLiquidityPct: 50 });
  });
  it('leaves base-side and unknown-side details untouched', () => {
    expect(orientPoolDetails(d, 'base')).toBe(d);
    expect(orientPoolDetails(d, null)).toBe(d);
  });
});

describe('nameFromPools', () => {
  const pool = (name: string, base: string, quote: string) => ({ name, baseTokenId: `solana_${base}`, quoteTokenId: `solana_${quote}` });
  it("takes the mint's side of the name, also when the mint is the quote token", () => {
    expect(nameFromPools([pool('MET / JUP', 'MET', 'JUP')], 'JUP')).toBe('JUP');
    expect(nameFromPools([pool('JUP / SOL', 'JUP', 'WSOL')], 'JUP')).toBe('JUP');
  });
  it('drops a fee tier suffix from the quote side', () => {
    expect(nameFromPools([pool('PYTH / JUP 1%', 'PYTH', 'JUP')], 'JUP')).toBe('JUP');
    expect(nameFromPools([pool('RAY / JUP 0.25%', 'RAY', 'JUP')], 'JUP')).toBe('JUP');
  });
  it('skips pools whose side is unknown and returns null when none is known', () => {
    const unknown = { name: 'MET / JUP', baseTokenId: null, quoteTokenId: null };
    expect(nameFromPools([unknown, pool('USDC / JUP', 'USDC', 'JUP')], 'JUP')).toBe('JUP');
    expect(nameFromPools([unknown], 'JUP')).toBeNull();
  });
});
