import { describe, expect, it, vi } from 'vitest';
import { UpstreamError } from '@/lib/http';
import { getMintInfo, getMintInfos, getWalletTokenBalances, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, type RpcLike } from './rpc';

const fakeRpc = (acc: unknown, tokenAccs: Record<string, unknown[]> = {}) => {
  const getAccountInfo = vi.fn(() => ({ send: async () => ({ value: acc }) }));
  const getTokenAccountsByOwner = vi.fn((_o: string, f: { programId: string }) => ({
    send: async () => ({ value: tokenAccs[f.programId] ?? [] }),
  }));
  return { rpc: { getAccountInfo, getTokenAccountsByOwner } as unknown as RpcLike, getAccountInfo, getTokenAccountsByOwner };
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

describe('getMintInfos', () => {
  const multiRpc = (accs: (id: string) => unknown) => {
    const getMultipleAccounts = vi.fn((ids: string[]) => ({ send: async () => ({ value: ids.map(accs) }) }));
    return { rpc: { getMultipleAccounts } as unknown as RpcLike, getMultipleAccounts };
  };

  it('maps mints to authorities, null for missing or non-mint accounts, both programs', async () => {
    const { rpc } = multiRpc((id) =>
      id === 'A' ? mintAcc(TOKEN_PROGRAM, { mintAuthority: 'X', freezeAuthority: null, decimals: 6, supply: '1' })
      : id === 'B' ? mintAcc(TOKEN_2022_PROGRAM, { mintAuthority: null, freezeAuthority: 'F', decimals: 6, supply: '1' })
      : id === 'C' ? mintAcc(TOKEN_PROGRAM, {}, 'account')
      : null,
    );
    const m = await getMintInfos(['A', 'B', 'C', 'D'], rpc);
    expect(m.get('A')).toEqual({ mintAuthority: 'X', freezeAuthority: null });
    expect(m.get('B')).toEqual({ mintAuthority: null, freezeAuthority: 'F' });
    expect(m.get('C')).toBeNull();
    expect(m.get('D')).toBeNull();
  });

  it('chunks above 100 mints', async () => {
    const { rpc, getMultipleAccounts } = multiRpc(() => null);
    const mints = Array.from({ length: 250 }, (_, i) => `M${i}`);
    const m = await getMintInfos(mints, rpc);
    expect(m.size).toBe(250);
    expect(getMultipleAccounts.mock.calls.map((c) => c[0].length)).toEqual([100, 100, 50]);
  });

  it('wraps RPC failure as UpstreamError', async () => {
    const rpc = { getMultipleAccounts: () => ({ send: async () => { throw new Error('down'); } }) } as unknown as RpcLike;
    await expect(getMintInfos(['A'], rpc)).rejects.toBeInstanceOf(UpstreamError);
  });
});
