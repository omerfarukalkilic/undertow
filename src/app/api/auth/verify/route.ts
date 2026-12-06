import { z } from 'zod';
import { guard, json } from '@/lib/auth/request';
import { createSession } from '@/lib/auth/session';
import { verifySignIn } from '@/lib/auth/siws';
import { getKV } from '@/lib/store/kv';

const Body = z
  .object({
    message: z.string().min(1).max(1024),
    signature: z.string().min(1).max(128),
    address: z.string().min(32).max(44),
  })
  .strict();

export async function POST(req: Request) {
  const g = await guard(req, 'auth-verify', 10, 'session');
  if ('error' in g) return g.error;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return json({ error: 'bad request' }, 400);
  }
  const body = Body.safeParse(raw);
  if (!body.success) return json({ error: 'bad request' }, 400);

  const ok = await verifySignIn(getKV(), { ...body.data, expectedDomain: g.domain });
  if (!ok) return json({ error: 'sign-in failed' }, 401);

  await createSession(body.data.address);
  return json({ wallet: body.data.address });
}
