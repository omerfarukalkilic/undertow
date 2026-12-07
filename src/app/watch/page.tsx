import type { Metadata } from 'next';
import { WatchList } from '@/components/watch-list';

export const metadata: Metadata = { title: 'Watchlist' };

export default function WatchPage() {
  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight">Watchlist</h1>
        <p className="max-w-prose text-muted">What changed in the tokens you follow since their last check, and the rule that flagged it.</p>
      </div>
      <WatchList />
    </div>
  );
}
