import { describe, expect, it } from 'vitest';
import { evidenceJson, formatAmount, formatUsd, shortAddress, utcLong, utcShort } from './format';

describe('format', () => {
  it('shortAddress keeps head and tail, leaves short strings alone', () => {
    expect(shortAddress('DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263')).toBe('DezX…B263');
    expect(shortAddress('MINT_012')).toBe('MINT_012');
  });

  it('formatUsd compacts by magnitude', () => {
    expect(formatUsd(950)).toBe('$950');
    expect(formatUsd(41_234)).toBe('$41.2K');
    expect(formatUsd(3_185_862)).toBe('$3.19M');
    expect(formatUsd(1_420_655_179)).toBe('$1.42B');
    expect(formatUsd(0.0042)).toBe('$0.0042');
    expect(formatUsd(Number.NaN)).toBe('—');
  });

  it('formatAmount groups digits', () => {
    expect(formatAmount(1234567.891)).toBe('1,234,567.89');
    expect(formatAmount(0.000123)).toBe('0.000123');
  });

  it('UTC formatting ignores the local zone', () => {
    expect(utcShort('2026-12-04T22:00:00.000Z')).toBe('12-04 22:00');
    expect(utcLong('2026-12-06T13:05:00Z')).toBe('2026-12-06 13:05 UTC');
    expect(utcShort('not a date')).toBe('not a date');
  });

  it('evidenceJson truncates long values and reports the full length', () => {
    const big = evidenceJson({ items: Array.from({ length: 500 }, (_, i) => i) }, 100);
    expect(big.truncated).toBe(true);
    expect(big.text).toHaveLength(100);
    expect(big.length).toBeGreaterThan(100);
    expect(evidenceJson({ a: 1 }).text).toBe('{\n  "a": 1\n}');
  });

  it('evidenceJson renders markup-looking strings as text, unchanged', () => {
    expect(evidenceJson('<img src=x onerror=alert(1)>').text).toBe('"<img src=x onerror=alert(1)>"');
  });
});
