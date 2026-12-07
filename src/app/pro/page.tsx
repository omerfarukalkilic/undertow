import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Button } from "@/components/button";
import { PayPro } from "@/components/pay-pro";
import { paymentConfig, type PaymentConfig } from "@/lib/solana/payment";
import { ASK_QUOTA_LIMITS, QUOTA_LIMITS } from "@/lib/store/limits";

export const metadata: Metadata = { title: "Pro" };

const ROWS = [
  { label: "Full analyses per day", free: String(QUOTA_LIMITS.free), pro: String(QUOTA_LIMITS.pro) },
  { label: "Questions about a report per day", free: String(ASK_QUOTA_LIMITS.free), pro: String(ASK_QUOTA_LIMITS.pro) },
  { label: "Watchlist", free: "3 tokens, checked when you open it", pro: "12 tokens, checked by a daily job (06:00 UTC)" },
  { label: "Wallet quick checks", free: "No daily limit", pro: "No daily limit" },
  { label: "Reopening a report from the last 15 minutes", free: "Does not count", pro: "Does not count" },
] as const;

export default function ProPage() {
  return (
    <div className="space-y-10">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight">Pro: more analyses per day</h1>
        <p className="max-w-prose text-muted">
          Pro is a 30-day pass paid once in USDC. It does not renew on its own: when it ends you are back on Free until you buy another
          pass. Counts reset every day at 00:00 UTC.
        </p>
        <p className="max-w-prose text-sm text-muted">
          The daily job checks up to 60 different tokens per run across all Pro watchlists. If more are watched, it continues where the
          previous run stopped, so a token may wait more than a day for its check. Open the watchlist and press Check now any time.
        </p>
      </div>

      <table className="w-full border-collapse text-left">
        <caption className="sr-only">Free and Pro plans compared</caption>
        <thead>
          <tr className="border-b border-rule">
            <th scope="col" className="py-2 pr-4 font-normal text-muted">
              <span className="sr-only">Feature</span>
            </th>
            <th scope="col" className="py-2 pr-4 font-semibold">
              Free
            </th>
            <th scope="col" className="py-2 font-semibold">
              Pro
            </th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map((r) => (
            <tr key={r.label} className="border-b border-rule">
              <th scope="row" className="py-3 pr-4 font-normal">
                {r.label}
              </th>
              <td className="py-3 pr-4 tabular-nums">{r.free}</td>
              <td className="py-3 font-medium tabular-nums">{r.pro}</td>
            </tr>
          ))}
          <tr className="border-b border-rule">
            <th scope="row" className="py-3 pr-4 font-normal">
              Price
            </th>
            <td className="py-3 pr-4 tabular-nums">Free</td>
            <td className="py-3 font-medium tabular-nums">
              <Suspense fallback="…">
                <ProPrice />
              </Suspense>
            </td>
          </tr>
        </tbody>
      </table>

      <section aria-labelledby="pay-h" className="space-y-4">
        <h2 id="pay-h" className="text-lg font-semibold">
          Get a 30-day pass
        </h2>
        <Suspense fallback={<p className="text-sm text-muted">Loading payment options…</p>}>
          <PaymentSlot />
        </Suspense>
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled aria-describedby="card-note">
            Pay with card
          </Button>
          <span id="card-note" className="text-sm text-muted">
            Pay with card — coming soon
          </span>
        </div>
      </section>
    </div>
  );
}

/** Payment settings are read per request (env), never baked in at build time; misconfigured env = unavailable. */
async function readPaymentConfig(): Promise<PaymentConfig | null> {
  await connection();
  try {
    return paymentConfig();
  } catch {
    return null;
  }
}

/** The configured price (PRO_PRICE_USDC), so the table and the payment button always agree. */
async function ProPrice() {
  const cfg = await readPaymentConfig();
  if (!cfg) return <>Not available on this deployment</>;
  return <>{cfg.priceUsdc} USDC for 30 days{cfg.network === "devnet" ? " (devnet test payment)" : ""}</>;
}

async function PaymentSlot() {
  const cfg = await readPaymentConfig();
  return <PayPro available={cfg !== null} network={cfg?.network ?? "devnet"} priceUsdc={cfg?.priceUsdc ?? 5} treasury={cfg?.treasury ?? null} />;
}
