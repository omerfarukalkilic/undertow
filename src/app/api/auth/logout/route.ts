import { guard, json } from '@/lib/auth/request';
import { clearSession } from '@/lib/auth/session';

export async function POST(req: Request) {
  const g = await guard(req, 'auth-logout', 30);
  if ('error' in g) return g.error;
  await clearSession();
  return json({ ok: true });
}
