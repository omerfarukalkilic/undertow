import { describe, expect, it } from 'vitest';
import { evidenceJson, formatAmount, formatDuration, formatNum, formatUsd, formatWindow, plural, shortAddress, utcLong, utcShort, formatAge, formatPrice } from './format';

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

  it('formatNum rounds and groups thousands', () => {
    expect(formatNum(47.4754)).toBe('47.5');
    expect(formatNum(1767861.4)).toBe('1,767,861.4');
    expect(formatNum(1767861.4, 0)).toBe('1,767,861');
    expect(formatNum(3)).toBe('3');
    expect(formatNum(-0.04)).toBe('0');
  });

  it('plural agrees with the displayed number', () => {
    expect(plural(1, 'pool')).toBe('1 pool');
    expect(plural(2, 'pool')).toBe('2 pools');
    expect(plural(0, 'pool')).toBe('0 pools');
    expect(plural(1.04, 'day')).toBe('1 day');
    expect(plural(1500, 'holder')).toBe('1,500 holders');
    expect(plural(2, 'address', 'addresses')).toBe('2 addresses');
  });

  it('formatDuration and formatWindow never print "0 hours"', () => {
    expect(formatDuration(0)).toBe('under 1 minute');
    expect(formatDuration(59_000)).toBe('under 1 minute');
    expect(formatDuration(60_000)).toBe('1 minute');
    expect(formatDuration(28 * 60_000)).toBe('28 minutes');
    expect(formatDuration(3_600_000)).toBe('1 hour');
    expect(formatDuration(5.5 * 3_600_000)).toBe('5.5 hours');
    expect(formatWindow(0)).toBe('a span under 1 minute');
    expect(formatWindow(30 * 60_000)).toBe('last 30 minutes');
    expect(formatWindow(5 * 3_600_000)).toBe('last 5 hours');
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

describe('formatPrice and formatAge', () => {
  it('prices keep 3 significant digits without scientific notation', () => {
    expect(formatPrice(0.00000012345)).toBe('$0.000000123');
    expect(formatPrice(0.04123)).toBe('$0.0412');
    expect(formatPrice(1.2345)).toBe('$1.23');
    expect(formatPrice(123456.7)).toBe('$123,457');
    expect(formatPrice(Number.NaN)).toBe('—');
  });
  it('ages are compact', () => {
    expect(formatAge(30_000)).toBe('1m');
    expect(formatAge(45 * 60_000)).toBe('45m');
    expect(formatAge(7 * 3_600_000)).toBe('7h');
    expect(formatAge(3 * 86_400_000)).toBe('3d');
  });
});
