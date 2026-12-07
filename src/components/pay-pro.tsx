'use client';

import {
  AccountRole,
  address,
  appendTransactionMessageInstructions,
  createSolanaRpc,
  createTransactionMessage,
  getBase58Decoder,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signAndSendTransactionMessageWithSigners,
  type Instruction,
} from '@solana/kit';
import { useConnectedWallet } from '@solana/kit-plugin-wallet/react';
import { useWalletAccountTransactionSendingSigner } from '@solana/react';
import {
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getTransferCheckedInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from '@solana-program/token';
import { useState } from 'react';
import { Address } from '@/components/address';
import { Button } from '@/components/button';
import { Notice } from '@/components/notice';
import { SignInPanel, WalletPicker } from '@/components/wallet-connect';
import { setSessionHint, useWalletContext } from '@/components/wallet-provider';
import { proConfirm, proIntent, type PaymentError, type PaymentIntent } from '@/lib/api-client';
import { shortAddress, utcLong } from '@/lib/format';
import { PUBLIC_SOLANA_RPC } from '@/lib/security-headers';

/*
 * USDC Pro pass. The browser builds a transferChecked (user ATA -> treasury ATA, treasury ATA created idempotently)
 * with the server-issued reference appended as a read-only account, sends it through the connected wallet, then asks
 * the server to verify it on-chain. Nothing here is trusted by the server beyond the signature.
 */

type Network = 'devnet' | 'mainnet';
type UiWalletAccount = NonNullable<ReturnType<typeof useConnectedWallet>>['account'];
export type PayProProps = { available: boolean; network: Network; priceUsdc: number; treasury: string | null };

// Public endpoints for blockhash and balance reads in the browser (verification happens server-side); the CSP allows these.
const PUBLIC_RPC: Record<Network, string> = PUBLIC_SOLANA_RPC;
const USDC_DECIMALS = 6;
const SEND_FEATURE = 'solana:signAndSendTransaction';
const CONFIRM_DELAYS_MS = [1500, 2500, 4000, 6000, 8000];

const explorerTx = (sig: string, network: Network) =>
  `https://explorer.solana.com/tx/${sig}${network === 'devnet' ? '?cluster=devnet' : ''}`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const errText = (e: unknown) => {
  const m = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  return (m || 'No details were given.').slice(0, 300);
};

type Phase =
  | { kind: 'idle' }
  | { kind: 'preparing' }
  | { kind: 'sending' }
  | { kind: 'confirming'; signature: string }
  | { kind: 'success'; proUntil: string; signature: string }
  | { kind: 'error'; title: string; detail: string; signature?: string; canRecheck?: boolean };

function verdictCopy(e: PaymentError | 'not_visible', price: number): { title: string; detail: string; canRecheck?: boolean } {
  switch (e) {
    case 'not_found':
    case 'not_visible':
      return {
        title: 'Payment sent, not confirmed yet',
        detail: 'The network has not shown this transaction to us yet. Wait a minute, then check again. Do not pay twice.',
        canRecheck: true,
      };
    case 'failed_tx':
      return { title: 'The transaction failed on-chain', detail: 'No USDC moved; only the network fee was spent. You can try again.' };
    case 'wrong_mint':
      return { title: 'The transfer was not in USDC', detail: 'Pro can only be paid in USDC. No Pro pass was added.' };
    case 'wrong_recipient':
      return { title: 'The USDC did not reach the Pro treasury', detail: 'No Pro pass was added. Keep the transaction signature below.' };
    case 'underpaid':
      return { title: 'The amount was too small', detail: `A pass costs ${price} USDC. No Pro pass was added. Keep the transaction signature below.` };
    case 'wrong_payer':
      return {
        title: 'Paid from a different wallet',
        detail: 'The USDC must come from the wallet you are signed in with. No Pro pass was added. Keep the transaction signature below.',
      };
    case 'missing_reference':
      return {
        title: 'Payment could not be matched to your request',
        detail: 'The payment request may be older than 30 minutes or belong to another wallet. No Pro pass was added. Keep the transaction signature below.',
      };
    case 'replayed':
      return { title: 'This payment was already used', detail: 'This transaction has already activated a Pro pass.' };
    case 'busy':
      return { title: 'Another payment is being applied', detail: 'Your Pro pass is being updated by another request. Check again in a few seconds.', canRecheck: true };
  }
}

export function PayPro({ available, network, priceUsdc, treasury }: PayProProps) {
  const { client, session, info } = useWalletContext();
  const connected = useConnectedWallet(client);
  const chain = `solana:${network}` as const;

  if (!available) {
    return (
      <Notice title="Payments are not configured on this deployment">
        USDC payments are switched off here, so no Pro pass can be bought right now. Nothing was charged.
      </Notice>
    );
  }

  return (
    <div className="space-y-4 rounded-md border border-border bg-surface px-4 py-4">
      <div className="space-y-1">
        {network === 'devnet' ? (
          <p className="text-sm font-semibold text-accent">Devnet test payment — no real money</p>
        ) : (
          <p className="text-sm font-semibold">Pays real USDC on Solana mainnet</p>
        )}
        <p className="text-sm text-muted">
          Sends <span className="tabular-nums text-foreground">{priceUsdc} USDC</span>
          {network === 'devnet' ? ' (devnet)' : ''} from your wallet to the Pro treasury
          {treasury ? (
            <>
              {' '}
              <Address value={treasury} label="treasury address" />
            </>
          ) : null}
          . The wallet also pays a small network fee in SOL.
        </p>
        {info?.plan === 'pro' && info.proUntil && (
          <p className="text-sm">
            You have Pro until <span className="font-mono">{utcLong(info.proUntil)}</span>. A new pass adds 30 days after that.
          </p>
        )}
      </div>

      {!session ? (
        <SignInPanel />
      ) : !connected ? (
        <WalletPicker intro="Connect the wallet you signed in with to pay." />
      ) : connected.account.address !== session ? (
        <Notice tone="warning" title="Connected wallet is not the signed-in wallet">
          You are signed in as <span className="font-mono">{shortAddress(session)}</span> but the wallet has{' '}
          <span className="font-mono">{shortAddress(connected.account.address)}</span> selected. Switch accounts in the wallet, or sign out
          and sign in again with this one. The payment must come from the signed-in wallet.
        </Notice>
      ) : !connected.account.chains.includes(chain) || !connected.account.features.includes(SEND_FEATURE) ? (
        <Notice tone="warning" title={`This wallet cannot send on Solana ${network}`}>
          The connected wallet does not offer {network === 'devnet' ? 'devnet' : 'mainnet'} transaction sending. Use a wallet that supports it
          {network === 'devnet' ? ' (for example Phantom or Solflare with devnet / testnet mode turned on)' : ''}.
        </Notice>
      ) : (
        <PayButton account={connected.account} chain={chain} network={network} priceUsdc={priceUsdc} />
      )}
    </div>
  );
}

function PayButton({ account, chain, network, priceUsdc }: { account: UiWalletAccount; chain: `solana:${string}`; network: Network; priceUsdc: number }) {
  const { refresh } = useWalletContext();
  const signer = useWalletAccountTransactionSendingSigner(account, chain);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const busy = phase.kind === 'preparing' || phase.kind === 'sending' || phase.kind === 'confirming';

  const confirmWithRetry = async (signature: string) => {
    setPhase({ kind: 'confirming', signature });
    for (let attempt = 0; ; attempt++) {
      const r = await proConfirm(signature);
      if (r.kind === 'ok') {
        setPhase({ kind: 'success', proUntil: r.proUntil, signature });
        await refresh();
        return;
      }
      const retryable =
        (r.kind === 'rejected' && (r.error === 'not_found' || r.error === 'busy')) || r.kind === 'upstream' || r.kind === 'network';
      if (retryable && attempt < CONFIRM_DELAYS_MS.length) {
        await sleep(CONFIRM_DELAYS_MS[attempt]);
        continue;
      }
      if (r.kind === 'rejected') return setPhase({ kind: 'error', signature, ...verdictCopy(r.error, priceUsdc) });
      if (r.kind === 'unauthorized') {
        setSessionHint(null);
        return setPhase({ kind: 'error', signature, title: 'Signed out', detail: 'Sign in again with the same wallet, then check this payment again.', canRecheck: true });
      }
      if (r.kind === 'payments_unavailable') {
        return setPhase({ kind: 'error', signature, title: 'Payments are not configured on this deployment', detail: 'Keep the transaction signature below.' });
      }
      if (r.kind === 'rate_limited') {
        return setPhase({ kind: 'error', signature, title: 'Too many requests', detail: 'Wait a minute, then check again.', canRecheck: true });
      }
      return setPhase({ kind: 'error', signature, ...verdictCopy('not_visible', priceUsdc) });
    }
  };

  const pay = async () => {
    if (busy) return;
    setPhase({ kind: 'preparing' });
    const i = await proIntent();
    if (i.kind !== 'ok') {
      if (i.kind === 'unauthorized') setSessionHint(null);
      const copy =
        i.kind === 'payments_unavailable'
          ? { title: 'Payments are not configured on this deployment', detail: 'Nothing was charged.' }
          : i.kind === 'rate_limited'
            ? { title: 'Too many requests', detail: 'Wait a minute and try again. Nothing was charged.' }
            : i.kind === 'unauthorized'
              ? { title: 'Signed out', detail: 'Sign in again, then pay. Nothing was charged.' }
              : { title: 'Could not start the payment', detail: 'The server did not answer. Try again in a moment. Nothing was charged.' };
      return setPhase({ kind: 'error', ...copy });
    }
    const intent: PaymentIntent = i.intent;
    if (intent.network !== network) {
      return setPhase({ kind: 'error', title: 'Payment settings changed', detail: 'Reload the page and try again. Nothing was charged.' });
    }

    let signature: string;
    try {
      const rpc = createSolanaRpc(PUBLIC_RPC[network]);
      const mint = address(intent.mint);
      const treasury = address(intent.recipient);
      const amount = BigInt(intent.amountRaw);
      const [source] = await findAssociatedTokenPda({ owner: signer.address, mint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
      const [destination] = await findAssociatedTokenPda({ owner: treasury, mint, tokenProgram: TOKEN_PROGRAM_ADDRESS });

      // Plain pre-check so "no USDC" is not a cryptic simulation error.
      let balance: bigint;
      try {
        balance = BigInt((await rpc.getTokenAccountBalance(source).send()).value.amount);
      } catch (e) {
        return setPhase({
          kind: 'error',
          title: `No ${network} USDC in this wallet`,
          detail: `The wallet has no USDC account on ${network}. The RPC said: ${errText(e)}`,
        });
      }
      if (balance < amount) {
        return setPhase({
          kind: 'error',
          title: `Not enough ${network} USDC`,
          detail: `The wallet holds ${Number(balance) / 10 ** USDC_DECIMALS} USDC; a pass costs ${intent.amount} USDC. Nothing was charged.`,
        });
      }

      const createAta = getCreateAssociatedTokenIdempotentInstruction({ payer: signer, ata: destination, owner: treasury, mint });
      const transfer = getTransferCheckedInstruction({ source, mint, destination, authority: signer, amount, decimals: USDC_DECIMALS });
      // Solana Pay style reference: read-only, non-signer key on the transfer; the token program ignores it.
      const transferWithRef: Instruction = {
        ...transfer,
        accounts: [...transfer.accounts, { address: address(intent.reference), role: AccountRole.READONLY }],
      };
      const { value: latestBlockhash } = await rpc.getLatestBlockhash().send();
      const message = pipe(
        createTransactionMessage({ version: 0 }),
        (m) => setTransactionMessageFeePayerSigner(signer, m),
        (m) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, m),
        (m) => appendTransactionMessageInstructions([createAta, transferWithRef], m),
      );
      setPhase({ kind: 'sending' });
      signature = getBase58Decoder().decode(await signAndSendTransactionMessageWithSigners(message));
    } catch (e) {
      return setPhase({
        kind: 'error',
        title: 'The wallet did not send the payment',
        detail: `If you did not reject it, the wallet may be on the wrong network (it must be on ${network}). The wallet said: ${errText(e)}`,
      });
    }
    await confirmWithRetry(signature);
  };

  return (
    <div className="space-y-3">
      {phase.kind !== 'success' && (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" disabled={busy} onClick={() => void pay()}>
            {phase.kind === 'preparing'
              ? 'Preparing…'
              : phase.kind === 'sending'
                ? 'Approve in your wallet…'
                : phase.kind === 'confirming'
                  ? 'Confirming payment…'
                  : `Pay ${priceUsdc} USDC`}
          </Button>
          {phase.kind === 'confirming' && (
            <span role="status" className="text-sm text-muted">
              Sent. Checking the transaction on-chain; this can take up to half a minute.
            </span>
          )}
        </div>
      )}
      {phase.kind === 'success' && (
        <Notice title={`Pro until ${utcLong(phase.proUntil)}`}>
          Payment verified on-chain. You now have 10 full analyses per day. <SignatureLine signature={phase.signature} network={network} />
        </Notice>
      )}
      {phase.kind === 'error' && (
        <Notice
          tone="error"
          title={phase.title}
          actions={
            phase.signature && phase.canRecheck ? (
              <Button onClick={() => void confirmWithRetry(phase.signature!)}>Check again</Button>
            ) : undefined
          }
        >
          {phase.detail}
          {phase.signature && <SignatureLine signature={phase.signature} network={network} />}
        </Notice>
      )}
    </div>
  );
}

function SignatureLine({ signature, network }: { signature: string; network: Network }) {
  return (
    <span className="mt-1 block">
      Transaction:{' '}
      <a href={explorerTx(signature, network)} target="_blank" rel="noreferrer noopener" className="font-mono break-all text-accent underline-offset-4 hover:underline">
        {signature}
      </a>
    </span>
  );
}
