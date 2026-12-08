import 'server-only';
import { z } from 'zod';

// Only COINGECKO_API_KEY is required for the data layer; the rest have defaults or are
// checked by the feature that needs them (LLM, payments, rate-limit store).
const optionalStr = z.string().min(1).optional();

const schema = z.object({
  COINGECKO_API_KEY: z.string().min(1),
  COINGECKO_API_PLAN: z.enum(['pro', 'demo']).default('pro'),
  ANTHROPIC_API_KEY: optionalStr,
  ANTHROPIC_MODEL: z.string().min(1).default('claude-haiku-5-5'),
  SOLANA_RPC_URL: optionalStr,
  SOLANA_PAYMENT_NETWORK: z.enum(['devnet', 'mainnet-beta']).default('devnet'),
  SOLANA_PAYMENT_RPC_URL: optionalStr,
  PRO_TREASURY_ADDRESS: optionalStr,
  PRO_PRICE_USDC: z.coerce.number().positive().default(5),
  // HS256 key for the session cookie. Length (32+) is checked by configProblems and lib/auth/session,
  // so a short value fails only the routes that use sessions, not search.
  SESSION_SECRET: optionalStr,
  // Expected SIWS domain (host[:port]). Required in production (auth routes return 500 without
  // it); outside production the request Host header is used as a fallback.
  APP_DOMAIN: optionalStr,
  LLM_DAILY_BUDGET_USD: z.coerce.number().positive().default(5),
  UPSTASH_REDIS_REST_URL: optionalStr,
  UPSTASH_REDIS_REST_TOKEN: optionalStr,
  // Bearer token Vercel Cron sends to /api/cron/watch. Only that route needs it (503 there without it).
  CRON_SECRET: optionalStr,
});

export type Env = z.infer<typeof schema>;

type RawEnv = Record<string, string | undefined>;

// Vercel's Upstash integration names its variables KV_REST_API_URL / KV_REST_API_TOKEN; they stand in for
// ours when ours are unset (never the read-only token: the store writes)
const ALIASES = [
  ['UPSTASH_REDIS_REST_URL', 'KV_REST_API_URL'],
  ['UPSTASH_REDIS_REST_TOKEN', 'KV_REST_API_TOKEN'],
] as const;

// empty strings (e.g. from `.env.example` copies) count as unset
const clean = (raw: RawEnv) => {
  const env = Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== undefined && v !== '')) as Record<string, string>;
  for (const [ours, theirs] of ALIASES) if (!env[ours] && env[theirs]) env[ours] = env[theirs];
  return env;
};

/** Validate a raw env record. Error text names variables only, never values. */
export function parseEnv(raw: RawEnv): Env {
  const r = schema.safeParse(clean(raw));
  if (r.success) return r.data;
  const names = [...new Set(r.error.issues.map((i) => String(i.path[0])))];
  throw new Error(`Invalid or missing environment variables: ${names.join(', ')}`);
}

/** A required setting is missing or invalid. `names` lists variable names only, never values. */
export class ConfigError extends Error {
  constructor(readonly names: string[]) {
    super(`Missing or invalid environment variables: ${names.join(', ')}`);
    this.name = 'ConfigError';
  }
}

export const MIN_SESSION_SECRET_LEN = 32;

// Without these a public deploy fails open (per-instance budget/quota/locks without Upstash, no mint/freeze
// authority checks without an RPC) or breaks confusingly (sign-in, sessions, the agent).
const PROD_REQUIRED = [
  'ANTHROPIC_API_KEY',
  'SOLANA_RPC_URL',
  'UPSTASH_REDIS_REST_URL',
  'UPSTASH_REDIS_REST_TOKEN',
  'APP_DOMAIN',
  'SESSION_SECRET',
] as const;

/** 'session' routes read or write the session cookie and need SESSION_SECRET in every environment. */
export type ConfigScope = 'public' | 'session';

/**
 * Names of missing or invalid variables for a route of `scope`; [] when the route may run.
 * Production requires the full set; dev and tests only need what the route itself uses, so `pnpm dev`
 * keeps working with the in-memory KV. Returns names only, never values.
 */
export function configProblems(scope: ConfigScope, raw: RawEnv = process.env, nodeEnv: string | undefined = process.env.NODE_ENV): string[] {
  const env = clean(raw);
  const bad = new Set<string>();
  const r = schema.safeParse(env);
  if (!r.success) for (const i of r.error.issues) bad.add(String(i.path[0]));
  const prod = nodeEnv === 'production';
  if (prod) for (const k of PROD_REQUIRED) if (!env[k]) bad.add(k);
  if ((prod || scope === 'session') && (env.SESSION_SECRET ?? '').length < MIN_SESSION_SECRET_LEN) bad.add('SESSION_SECRET');
  // host[:port] only: a scheme or path never matches the SIWS message domain, so sign-in would fail
  if (env.APP_DOMAIN?.includes('/')) bad.add('APP_DOMAIN');
  return [...bad].sort();
}

let cached: Env | undefined;

export function getEnv(): Env {
  return (cached ??= parseEnv(process.env));
}
