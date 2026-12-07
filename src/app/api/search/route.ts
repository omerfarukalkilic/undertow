import { guard, json } from '@/lib/auth/request';
import { searchTokens } from '@/lib/search';

export async function GET(req: Request) {
  const g = await guard(req, 'search', 30);
  if ('error' in g) return g.error;
  const q = (new URL(req.url).searchParams.get('q') ?? '').trim();
  if (q.length < 2 || q.length > 40) return json({ error: 'invalid query' }, 400);
  try {
    return json({ results: await searchTokens(q) });
  } catch (err) {
    console.error('[api/search]', err instanceof Error ? err.message : '');
    return json({ error: 'upstream error' }, 502);
  }
}
