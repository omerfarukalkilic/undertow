import 'server-only';
import { createSolanaRpc } from '@solana/kit';
import { getEnv } from '@/lib/env';
import { UpstreamError } from '@/lib/http';

export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

export type TokenProgram = 'spl-token' | 'token-2022';
const PROGRAMS: Array<[string, TokenProgram]> = [
  [TOKEN_PROGRAM, 'spl-token'],
  [TOKEN_2022_PROGRAM, 'token-2022'],
];

export interface MintInfo {
  mintAuthority: string | null;
  freezeAuthority: string | null;
  decimals: number;
  supply: string;
  program: TokenProgram;
}

export interface WalletTokenBalance {
  mint: string;
  uiAmount: number;
  decimals: number;
  program: TokenProgram;
}

// The subset of the @solana/kit RPC we use. Tests inject a fake; production uses createSolanaRpc.
// Addresses are plain strings here (kit brands them); we cast at the boundary.
export interface RpcLike {
  getAccountInfo(address: string, config: { encoding: 'jsonParsed' }): { send(): Promise<{ value: unknown }> };
  getTokenAccountsByOwner(
    owner: string,
    filter: { programId: string },
    config: { encoding: 'jsonParsed' },
  ): { send(): Promise<{ value: unknown[] }> };
}

export function defaultRpc(): RpcLike {
  const url = getEnv().SOLANA_RPC_URL;
  if (!url) throw new UpstreamError('upstream', 'SOLANA_RPC_URL is not configured');
  return createSolanaRpc(url) as unknown as RpcLike;
}

const rec = (v: unknown): Record<string, unknown> | undefined =>
  v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : undefined;
const strOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);

async function rpcCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof UpstreamError) throw err;
    throw new UpstreamError('upstream', `Solana RPC error: ${err instanceof Error ? err.message : 'unknown'}`);
  }
}

export async function getMintInfo(mint: string, rpc: RpcLike = defaultRpc()): Promise<MintInfo> {
  const { value } = await rpcCall(() => rpc.getAccountInfo(mint, { encoding: 'jsonParsed' }).send());
  const acc = rec(value);
  if (!acc) throw new UpstreamError('not_found', 'Mint account not found');
  const program = PROGRAMS.find(([addr]) => addr === acc.owner)?.[1];
  const parsed = rec(rec(acc.data)?.parsed);
  const info = rec(parsed?.info);
  if (!program || parsed?.type !== 'mint' || !info) throw new UpstreamError('not_found', 'Account is not a token mint');
  if (typeof info.decimals !== 'number' || typeof info.supply !== 'string') {
    throw new UpstreamError('upstream', 'Unexpected mint account shape');
  }
  return {
    mintAuthority: strOrNull(info.mintAuthority),
    freezeAuthority: strOrNull(info.freezeAuthority),
    decimals: info.decimals,
    supply: info.supply,
    program,
  };
}

export async function getWalletTokenBalances(owner: string, rpc: RpcLike = defaultRpc()): Promise<WalletTokenBalance[]> {
  const results = await Promise.all(
    PROGRAMS.map(async ([programId, program]) => {
      const { value } = await rpcCall(() =>
        rpc.getTokenAccountsByOwner(owner, { programId }, { encoding: 'jsonParsed' }).send(),
      );
      const out: WalletTokenBalance[] = [];
      for (const item of value) {
        const info = rec(rec(rec(rec(item)?.account)?.data)?.parsed)?.info;
        const i = rec(info);
        const amt = rec(i?.tokenAmount);
        if (!i || !amt || typeof i.mint !== 'string' || typeof amt.decimals !== 'number') continue;
        // uiAmount is null for some large balances; uiAmountString is the reliable form
        const ui = typeof amt.uiAmount === 'number' ? amt.uiAmount : Number(amt.uiAmountString);
        if (!Number.isFinite(ui) || ui === 0) continue;
        out.push({ mint: i.mint, uiAmount: ui, decimals: amt.decimals, program });
      }
      return out;
    }),
  );
  return results.flat();
}
