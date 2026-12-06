import 'server-only';
import { z } from 'zod';

// Only COINGECKO_API_KEY is required for the data layer; the rest have defaults or are
// checked by the feature that needs them (LLM, payments, rate-limit store).
const optionalStr = z.string().min(1).optional();

const schema = z.object({
  COINGECKO_API_KEY: z.string().min(1),
  COINGECKO_API_PLAN: z.enum(['pro', 'demo']).default('pro'),
  ANTHROPIC_API_KEY: optionalStr,
  ANTHROPIC_MODEL: z.string().min(1).default('claude-opus-5-5'),
  SOLANA_RPC_URL: optionalStr,
  SOLANA_PAYMENT_NETWORK: z.enum(['devnet', 'mainnet-beta']).default('devnet'),
  SOLANA_PAYMENT_RPC_URL: optionalStr,
  PRO_TREASURY_ADDRESS: optionalStr,
  PRO_PRICE_USDC: z.coerce.number().positive().default(5),
  // HS256 key for the session cookie; checked at call time by lib/auth/session.
  SESSION_SECRET: z.string().min(32).optional(),
  // Expected SIWS domain (host[:port]). Required in production (auth routes return 500 without
  // it); outside production the request Host header is used as a fallback.
  APP_DOMAIN: optionalStr,
  LLM_DAILY_BUDGET_USD: z.coerce.number().positive().default(5),
  UPSTASH_REDIS_REST_URL: optionalStr,
  UPSTASH_REDIS_REST_TOKEN: optionalStr,
});

export type Env = z.infer<typeof schema>;

/** Validate a raw env record. Error text names variables only, never values. */
export function parseEnv(raw: Record<string, string | undefined>): Env {
  // empty strings (e.g. from `.env.example` copies) count as unset
  const cleaned = Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== undefined && v !== ''));
  const r = schema.safeParse(cleaned);
  if (r.success) return r.data;
  const names = [...new Set(r.error.issues.map((i) => String(i.path[0])))];
  throw new Error(`Invalid or missing environment variables: ${names.join(', ')}`);
}

let cached: Env | undefined;

export function getEnv(): Env {
  return (cached ??= parseEnv(process.env));
}
