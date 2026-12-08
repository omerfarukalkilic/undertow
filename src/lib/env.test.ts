import { describe, expect, it } from 'vitest';
import { configProblems, getEnv, parseEnv } from './env';

describe('getEnv', () => {
  it('error names missing var without value', () => {
    expect(() => parseEnv({ COINGECKO_API_PLAN: 'secret-looking-value' })).toThrowError(/COINGECKO_API_KEY/);
    try {
      parseEnv({ COINGECKO_API_PLAN: 'secret-looking-value' });
    } catch (e) {
      expect(String(e)).not.toContain('secret-looking-value');
    }
  });

  it('does not leak a bad value of a set var', () => {
    try {
      parseEnv({ COINGECKO_API_KEY: 'k', COINGECKO_API_PLAN: 'hunter2' });
      throw new Error('should fail');
    } catch (e) {
      expect(String(e)).toContain('COINGECKO_API_PLAN');
      expect(String(e)).not.toContain('hunter2');
    }
  });

  it('applies defaults and coerces numbers', () => {
    const env = parseEnv({ COINGECKO_API_KEY: 'k', PRO_PRICE_USDC: '7' });
    expect(env.COINGECKO_API_PLAN).toBe('pro');
    expect(env.PRO_PRICE_USDC).toBe(7);
    expect(env.LLM_DAILY_BUDGET_USD).toBe(5);
    expect(env.SOLANA_PAYMENT_NETWORK).toBe('devnet');
  });

  it('defaults the agent model to Haiku and keeps an override', () => {
    expect(parseEnv({ COINGECKO_API_KEY: 'k' }).ANTHROPIC_MODEL).toBe('claude-haiku-5-5');
    expect(parseEnv({ COINGECKO_API_KEY: 'k', ANTHROPIC_MODEL: 'claude-opus-5-5' }).ANTHROPIC_MODEL).toBe('claude-opus-5-5');
  });

  it('getEnv reads process.env and caches', () => {
    process.env.COINGECKO_API_KEY = 'k';
    expect(getEnv()).toBe(getEnv());
  });

  it('SESSION_SECRET is optional in the schema (length checked by configProblems); APP_DOMAIN optional', () => {
    // a short secret must not take down routes that do not use sessions (search)
    expect(parseEnv({ COINGECKO_API_KEY: 'k', SESSION_SECRET: 'short' }).SESSION_SECRET).toBe('short');
    const env = parseEnv({ COINGECKO_API_KEY: 'k', SESSION_SECRET: 'x'.repeat(32), APP_DOMAIN: 'example.com' });
    expect(env.SESSION_SECRET).toHaveLength(32);
    expect(env.APP_DOMAIN).toBe('example.com');
    expect(parseEnv({ COINGECKO_API_KEY: 'k' }).APP_DOMAIN).toBeUndefined();
  });
});

describe('configProblems', () => {
  const SECRET_VAL = 'v'.repeat(40);
  const full = {
    COINGECKO_API_KEY: 'cg-value',
    ANTHROPIC_API_KEY: 'an-value',
    SOLANA_RPC_URL: 'https://rpc-value.example',
    UPSTASH_REDIS_REST_URL: 'https://upstash-value.example',
    UPSTASH_REDIS_REST_TOKEN: 'up-token-value',
    APP_DOMAIN: 'app.example.com',
    SESSION_SECRET: SECRET_VAL,
  };
  const without = (k: keyof typeof full) => Object.fromEntries(Object.entries(full).filter(([n]) => n !== k));

  it('production with every variable set has no problems', () => {
    expect(configProblems('public', full, 'production')).toEqual([]);
    expect(configProblems('session', full, 'production')).toEqual([]);
  });

  it('production names each missing required variable, and only its name', () => {
    for (const k of Object.keys(full) as (keyof typeof full)[]) {
      const got = configProblems('public', without(k), 'production');
      expect(got).toEqual([k]);
      for (const v of Object.values(full)) expect(got.join(',')).not.toContain(v);
    }
  });

  it("production accepts Vercel's Upstash integration names, but not its read-only token", () => {
    const { UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: token, ...rest } = full;
    expect(configProblems('public', { ...rest, KV_REST_API_URL: url, KV_REST_API_TOKEN: token }, 'production')).toEqual([]);
    expect(configProblems('public', { ...rest, KV_REST_API_URL: url, KV_REST_API_READ_ONLY_TOKEN: token }, 'production')).toEqual(['UPSTASH_REDIS_REST_TOKEN']);
    // our own names win when both are set
    expect(parseEnv({ ...full, KV_REST_API_URL: 'https://other.example' }).UPSTASH_REDIS_REST_URL).toBe(url);
    expect(parseEnv({ ...rest, KV_REST_API_URL: url, KV_REST_API_TOKEN: token }).UPSTASH_REDIS_REST_TOKEN).toBe(token);
  });

  it('production treats empty strings as unset', () => {
    expect(configProblems('public', { ...full, UPSTASH_REDIS_REST_TOKEN: '' }, 'production')).toEqual(['UPSTASH_REDIS_REST_TOKEN']);
  });

  it('production rejects a short SESSION_SECRET and an APP_DOMAIN with a scheme or path', () => {
    expect(configProblems('public', { ...full, SESSION_SECRET: 'short' }, 'production')).toEqual(['SESSION_SECRET']);
    expect(configProblems('public', { ...full, APP_DOMAIN: 'https://app.example.com' }, 'production')).toEqual(['APP_DOMAIN']);
    expect(configProblems('public', { ...full, APP_DOMAIN: 'app.example.com/' }, 'production')).toEqual(['APP_DOMAIN']);
    expect(configProblems('public', { ...full, APP_DOMAIN: 'app.example.com:8443' }, 'production')).toEqual([]);
  });

  it('dev: only COINGECKO_API_KEY for public routes; no Upstash/RPC/LLM needed', () => {
    expect(configProblems('public', { COINGECKO_API_KEY: 'k' }, 'development')).toEqual([]);
    expect(configProblems('public', {}, 'test')).toEqual(['COINGECKO_API_KEY']);
    expect(configProblems('public', { COINGECKO_API_KEY: 'k', SESSION_SECRET: 'short' }, 'development')).toEqual([]);
  });

  it('every environment requires a 32+ char SESSION_SECRET for session routes', () => {
    expect(configProblems('session', { COINGECKO_API_KEY: 'k' }, 'development')).toEqual(['SESSION_SECRET']);
    expect(configProblems('session', { COINGECKO_API_KEY: 'k', SESSION_SECRET: 'short' }, 'test')).toEqual(['SESSION_SECRET']);
    expect(configProblems('session', { COINGECKO_API_KEY: 'k', SESSION_SECRET: SECRET_VAL }, 'development')).toEqual([]);
  });

  it('reports invalid schema values by name only', () => {
    const got = configProblems('public', { COINGECKO_API_KEY: 'k', COINGECKO_API_PLAN: 'hunter2' }, 'development');
    expect(got).toEqual(['COINGECKO_API_PLAN']);
  });
});
