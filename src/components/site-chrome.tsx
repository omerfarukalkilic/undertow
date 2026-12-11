'use client';

import { Suspense } from 'react';
import { usePathname } from 'next/navigation';
import { SearchBox } from './search-box';
import Link from 'next/link';
import { SessionStatus } from '@/components/wallet-connect';
import { useWalletContext } from '@/components/wallet-provider';
import { COINGECKO_API_URL } from '@/lib/site';

export function SiteHeader() {
  return <Suspense fallback={<HeaderBar path="" />}><ActiveHeader /></Suspense>;
}

function ActiveHeader() {
  const path = usePathname();
  return <HeaderBar path={path} />;
}

function HeaderBar({ path }: { path: string }) {
  return <header className="studio-header">
    <Link href="/" className="studio-brand"><svg aria-hidden="true" viewBox="0 0 60 32"><path d="M1 28 23 3c8-7 14 16 23 10L59 3 39 27C30 34 22 10 13 20Z" fill="currentColor"/><path d="M17 15c9-7 15 10 23 5M21 11c8-5 15 10 23 5" fill="none" stroke="#172121"/></svg>Undertow</Link>
    <nav aria-label="Main">{[['/', 'Explore'], ['/markets', 'Markets'], ['/cases', 'Cases'], ['/watch', 'Watchlist'], ['/wallet', 'Wallet scan'], ['/pro', 'Pro']].map(([href,label]) =>
      <Link key={href} href={href} aria-current={(href==='/' ? path==='/' || path==='/example' || path.startsWith('/token/') : href==='/cases' ? path.startsWith('/cases') : path===href) ? 'page' : undefined}>{label}{href==='/watch' && <UnreadBadge/>}</Link>)}</nav>
    <SearchBox key={path} compact /><SessionStatus />
  </header>;
}

/** Pro: changes the daily check found that the watchlist page has not shown yet. */
function UnreadBadge() {
  const n = useWalletContext().info?.unread ?? 0;
  if (!n) return null;
  return <span className="nav-badge">{n > 9 ? '9+' : n}<span className="sr-only"> new watchlist {n === 1 ? 'change' : 'changes'}</span></span>;
}

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-rule">
      <div className="flex flex-wrap justify-between gap-x-6 gap-y-2 px-[max(16px,2%)] py-6 text-sm text-muted">
        <p>
          Data by{' '}
          <a href={COINGECKO_API_URL} className="text-accent underline underline-offset-2" target="_blank" rel="noopener noreferrer">
            CoinGecko API
          </a>
        </p>
        <p>
          Not financial advice. Risk levels are computed by Undertow, not by CoinGecko.{' '}
          <Link href="/calibration" className="text-accent underline underline-offset-2">
            Are the signals right?
          </Link>
        </p>
      </div>
    </footer>
  );
}
