import { describe, expect, it } from 'vitest';
import { clientIp } from './request';

const r = (headers: Record<string, string>) => new Request('http://localhost/', { headers });

describe('clientIp', () => {
  it('ignores a spoofed left-most x-forwarded-for entry', () => {
    expect(clientIp(r({ 'x-forwarded-for': '6.6.6.6, 1.2.3.4' }))).toBe('1.2.3.4');
    expect(clientIp(r({ 'x-forwarded-for': ' 1.2.3.4 ' }))).toBe('1.2.3.4');
  });

  it('prefers x-vercel-forwarded-for (first entry), then x-real-ip', () => {
    expect(
      clientIp(r({ 'x-vercel-forwarded-for': '7.7.7.7, 2.2.2.2', 'x-real-ip': '8.8.8.8', 'x-forwarded-for': '9.9.9.9' })),
    ).toBe('7.7.7.7');
    expect(clientIp(r({ 'x-real-ip': ' 8.8.8.8 ', 'x-forwarded-for': '9.9.9.9' }))).toBe('8.8.8.8');
  });

  it('falls back to unknown and skips empty values', () => {
    expect(clientIp(r({}))).toBe('unknown');
    expect(clientIp(r({ 'x-vercel-forwarded-for': ' ', 'x-forwarded-for': '1.2.3.4, ' }))).toBe('unknown');
  });

  it('caps the value at 64 chars', () => {
    expect(clientIp(r({ 'x-real-ip': 'a'.repeat(500) }))).toHaveLength(64);
  });
});
