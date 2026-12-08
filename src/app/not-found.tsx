import type { Metadata } from 'next';
import { LinkButton } from '@/components/button';
import { Notice } from '@/components/notice';

export const metadata: Metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <div className="max-w-3xl space-y-4">
      <h1 className="page-title">Page not found</h1>
      <Notice tone="info" title="There is no page at this address" actions={<LinkButton href="/">Back to search</LinkButton>}>
        To check a token, search for it by name or paste its mint address.
      </Notice>
    </div>
  );
}
