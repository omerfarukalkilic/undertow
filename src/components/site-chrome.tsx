import Link from 'next/link';
import { SessionStatus } from '@/components/wallet-connect';
import { COINGECKO_API_URL } from '@/lib/site';

const NAV = [
  { href: '/', label: 'Search' },
  { href: '/wallet', label: 'Wallet check' },
  { href: '/pro', label: 'Pro' },
] as const;

export function SiteHeader() {
  return (
    <header className="border-b border-rule">
      <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3">
        <Link href="/" className="font-semibold tracking-tight">
          Token Risk Agent
        </Link>
        <nav aria-label="Main" className="flex flex-wrap items-center gap-x-1 text-sm">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className="inline-flex min-h-9 items-center rounded-md px-2 text-muted transition-colors hover:text-foreground pointer-coarse:min-h-11">
              {n.label}
            </Link>
          ))}
        </nav>
        <SessionStatus />
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-rule">
      <div className="mx-auto flex max-w-3xl flex-wrap justify-between gap-x-6 gap-y-2 px-4 py-6 text-sm text-muted">
        <p>
          Data by{' '}
          <a href={COINGECKO_API_URL} className="text-accent underline underline-offset-2" target="_blank" rel="noopener noreferrer">
            CoinGecko API
          </a>
        </p>
        <p>Not financial advice. Risk levels are computed by Token Risk Agent, not by CoinGecko.</p>
      </div>
    </footer>
  );
}
