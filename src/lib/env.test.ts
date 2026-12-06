import { describe, expect, it } from 'vitest';
import { getEnv, parseEnv } from './env';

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

  it('getEnv reads process.env and caches', () => {
    process.env.COINGECKO_API_KEY = 'k';
    expect(getEnv()).toBe(getEnv());
  });

  it('SESSION_SECRET must be at least 32 chars; APP_DOMAIN optional', () => {
    expect(() => parseEnv({ COINGECKO_API_KEY: 'k', SESSION_SECRET: 'short' })).toThrowError(/SESSION_SECRET/);
    const env = parseEnv({ COINGECKO_API_KEY: 'k', SESSION_SECRET: 'x'.repeat(32), APP_DOMAIN: 'example.com' });
    expect(env.SESSION_SECRET).toHaveLength(32);
    expect(env.APP_DOMAIN).toBe('example.com');
    expect(parseEnv({ COINGECKO_API_KEY: 'k' }).APP_DOMAIN).toBeUndefined();
  });
});
