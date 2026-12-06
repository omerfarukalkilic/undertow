import type { Metadata } from "next";
import { WalletScan } from "@/components/wallet-scan";

export const metadata: Metadata = { title: "Wallet check" };

export default function WalletPage() {
  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight">Check the tokens in a wallet</h1>
        <p className="max-w-prose text-muted">
          A free quick check of up to 50 tokens: mint and freeze authority, holder share and liquidity, without the AI agent. It does not
          use your daily analyses.
        </p>
      </div>
      <WalletScan />
    </div>
  );
}
