import { describe, expect, it, vi } from 'vitest';
import { UpstreamError } from '@/lib/http';
import { getMintInfo, getWalletTokenBalances, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, type RpcLike } from './rpc';

const fakeRpc = (acc: unknown, tokenAccs: Record<string, unknown[]> = {}) => {
  const getAccountInfo = vi.fn(() => ({ send: async () => ({ value: acc }) }));
  const getTokenAccountsByOwner = vi.fn((_o: string, f: { programId: string }) => ({
    send: async () => ({ value: tokenAccs[f.programId] ?? [] }),
  }));
  return { rpc: { getAccountInfo, getTokenAccountsByOwner } as RpcLike, getAccountInfo, getTokenAccountsByOwner };
};

const mintAcc = (owner: string, info: object, type = 'mint') => ({
  owner,
  data: { program: 'spl-token', parsed: { type, info }, space: 82 },
});

describe('getMintInfo', () => {
  it('parses jsonParsed mint with null authorities', async () => {
    const { rpc, getAccountInfo } = fakeRpc(
      mintAcc(TOKEN_PROGRAM, { mintAuthority: null, freezeAuthority: null, decimals: 6, supply: '999', isInitialized: true }),
    );
    expect(await getMintInfo('M', rpc)).toEqual({
      mintAuthority: null,
      freezeAuthority: null,
      decimals: 6,
      supply: '999',
      program: 'spl-token',
    });
    expect(getAccountInfo).toHaveBeenCalledWith('M', { encoding: 'jsonParsed' });
  });

  it('keeps authorities and detects token-2022', async () => {
    const { rpc } = fakeRpc(mintAcc(TOKEN_2022_PROGRAM, { mintAuthority: 'A', freezeAuthority: 'F', decimals: 9, supply: '1' }));
    const m = await getMintInfo('M', rpc);
    expect(m).toMatchObject({ mintAuthority: 'A', freezeAuthority: 'F', program: 'token-2022' });
  });

  it('throws not_found for missing account and for non-mint accounts', async () => {
    await expect(getMintInfo('M', fakeRpc(null).rpc)).rejects.toMatchObject({ kind: 'not_found' });
    const tokenAcc = mintAcc(TOKEN_PROGRAM, {}, 'account');
    await expect(getMintInfo('M', fakeRpc(tokenAcc).rpc)).rejects.toMatchObject({ kind: 'not_found' });
    const other = { owner: '11111111111111111111111111111111', data: ['', 'base64'] };
    await expect(getMintInfo('M', fakeRpc(other).rpc)).rejects.toBeInstanceOf(UpstreamError);
  });

  it('wraps rpc failures as UpstreamError(upstream)', async () => {
    const rpc = { getAccountInfo: () => ({ send: async () => Promise.reject(new Error('boom')) }) } as unknown as RpcLike;
    await expect(getMintInfo('M', rpc)).rejects.toMatchObject({ kind: 'upstream' });
  });
});

describe('getWalletTokenBalances', () => {
  const ta = (mint: string, uiAmount: number | null, uiAmountString: string, decimals = 6) => ({
    account: { data: { parsed: { info: { mint, tokenAmount: { uiAmount, uiAmountString, decimals } } } } },
  });

  it('queries both programs, merges and drops zero balances', async () => {
    const { rpc, getTokenAccountsByOwner } = fakeRpc(null, {
      [TOKEN_PROGRAM]: [ta('A', 5, '5'), ta('Z', 0, '0')],
      [TOKEN_2022_PROGRAM]: [ta('B', null, '1234.5', 9)],
    });
    const out = await getWalletTokenBalances('O', rpc);
    expect(getTokenAccountsByOwner).toHaveBeenCalledTimes(2);
    expect(out).toEqual([
      { mint: 'A', uiAmount: 5, decimals: 6, program: 'spl-token' },
      { mint: 'B', uiAmount: 1234.5, decimals: 9, program: 'token-2022' },
    ]);
  });
});
