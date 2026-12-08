import { describe, expect, it } from 'vitest';
import { leadFigure } from './lead-figure';

describe('leadFigure', () => {
  it('takes the first amount, percentage or multiple as written', () => {
    expect(leadFigure('The price rose about 1,701% and then fell 92.0% from its peak.')).toBe('1,701%');
    expect(leadFigure('About $314K traded in 24 hours against about $34.6K of liquidity.')).toBe('$314K');
    expect(leadFigure('Hourly volume reached $731K, 28.6x the 7d hourly median.')).toBe('$731K');
    expect(leadFigure('24h volume is 11.4x liquidity.')).toBe('11.4x');
  });
  it('skips bare counts and returns null without a figure', () => {
    expect(leadFigure('Top 10 holders, not counting pool accounts, own 17.7% of supply.')).toBe('17.7%');
    expect(leadFigure('Mint and freeze authority are both revoked.')).toBeNull();
    expect(leadFigure('Seen in 3 exchanges')).toBeNull();
  });
});
