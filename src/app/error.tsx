'use client';

import { useEffect } from 'react';
import { Button, LinkButton } from '@/components/button';
import { Notice } from '@/components/notice';

// Route-level error boundary (this Next.js version passes `retry`). No error details are shown to the user.
export default function RouteError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error('[ui] render error', error instanceof Error ? error.message : '');
  }, [error]);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold tracking-tight">This page could not be shown</h1>
      <Notice
        tone="error"
        title="Something on this page failed to render"
        actions={
          <>
            <Button variant="primary" onClick={() => retry()}>
              Try again
            </Button>
            <LinkButton href="/">Back to search</LinkButton>
          </>
        }
      >
        Try again. If it keeps failing, reload the page or go back to search.
      </Notice>
    </div>
  );
}
