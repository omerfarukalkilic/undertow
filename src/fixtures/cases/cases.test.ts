import { describe, expect, it } from 'vitest';
import { checkCoverage } from '@/lib/report-state';
import { CASES } from './index';

// headlines are written by hand: every number in one must come from that report's own timeline (or its signals)
const numbersIn = (s: string) => (s.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, ''));

describe('case files', () => {
  it('every headline number appears in its own report, and no headline accuses', () => {
    for (const c of CASES) {
      const source = [...c.result.timeline.map((e) => e.summary), ...c.result.signals.map((s) => s.summary)].join(' ').replace(/,/g, '');
      for (const n of numbersIn(c.headline)) expect(source, `${c.slug}: ${n}`).toContain(n);
      expect(c.headline).not.toMatch(/scam|rug|fraud|stole/i);
    }
  });

  it('each case has an AI report and a level (its critical checks all ran)', () => {
    for (const c of CASES) {
      expect(c.result.report, c.slug).not.toBeNull();
      expect(checkCoverage(c.result.signals).rated, c.slug).toBe(true);
    }
  });
});
