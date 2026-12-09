import { describe, expect, it } from 'vitest';
import { EvidenceStore, type EvidenceId } from '@/lib/evidence';
import type { ReportDraft } from '@/lib/agent/report-schema';
import { reportDraftSchema } from '@/lib/agent/report-schema';
import { extractNumbers, isEmptyReport, SUMMARY_WITHHELD, verifyReport, type Figure } from './verify';

const setup = () => {
  const store = new EvidenceStore();
  const e1 = store.add('t', 'liquidity', { usd: 1_200_000 });
  const e2 = store.add('t', 'top10', { share: 38 });
  return { store, e1, e2 };
};
const NOW = Date.parse('2026-12-06T12:00:00Z');
const draft = (over: Partial<ReportDraft> = {}): ReportDraft => ({
  summary: 'Looks risky.',
  keyPoints: [],
  findings: [],
  agentEvents: [],
  ...over,
});

describe('verifyReport', () => {
  it('valid claim with matching figure passes', () => {
    const { store, e1 } = setup();
    const claim = { text: 'Liquidity is $1.2M.', figures: [{ value: 1_200_000, evidence: e1, path: 'usd' }] };
    const r = verifyReport(draft({ findings: [claim] }), store);
    expect(r.findings).toEqual([claim]);
    expect(r.rejected).toEqual([]);
  });

  describe('evidence shapes models actually cite (smoke test)', () => {
    const shapes = () => {
      const store = new EvidenceStore();
      const trades = store.add('tool:get_wallet_activity', 'Wallet activity', { wallet: 'WALLET_X', tradeCount: 12, items: [{ buys: 4, sells: 8 }] });
      const derived = store.add('derived:event_repeated_sells', 'Repeated sells', { value: 2, inputs: [trades] });
      const nested = store.add('cg', 'nested', { data: { x: 7 } });
      return { store, trades, derived, nested };
    };
    const one = (store: EvidenceStore, text: string, f: Figure) =>
      verifyReport(draft({ findings: [{ text, figures: [f] }] }), store);

    it('derived evidence cited with no path is kept; path "value" too', () => {
      const { store, derived } = shapes();
      expect(one(store, 'Repeated sell events: 2.', { value: 2, evidence: derived }).rejected).toEqual([]);
      expect(one(store, 'Repeated sell events: 2.', { value: 2, evidence: derived, path: 'value' }).rejected).toEqual([]);
    });

    it('data.-prefixed path against a stored object without a data key is kept', () => {
      const { store, trades } = shapes();
      const r = one(store, 'The wallet made 12 trades.', { value: 12, evidence: trades, path: 'data.tradeCount' });
      expect(r.rejected).toEqual([]);
      expect(one(store, 'The wallet made 4 buys.', { value: 4, evidence: trades, path: 'data.items.0.buys' }).rejected).toEqual([]);
    });

    it('data.x resolves inside a real data key; a wrong path is still rejected', () => {
      const { store, trades, nested } = shapes();
      expect(one(store, 'The value is 7 units.', { value: 7, evidence: nested, path: 'data.x' }).rejected).toEqual([]);
      expect(one(store, 'The wallet made 4 buys.', { value: 4, evidence: trades, path: 'data.items.0.nope' }).rejected[0].reason).toBe('unknown_evidence');
    });
  });

  it('figure off by 10% -> value_mismatch', () => {
    const { store, e1 } = setup();
    const claim = { text: 'Liquidity is $1.32M.', figures: [{ value: 1_320_000, evidence: e1, path: 'usd' }] };
    const r = verifyReport(draft({ findings: [claim] }), store);
    expect(r.findings).toEqual([]);
    expect(r.rejected).toMatchObject([{ claim: claim.text, reason: 'value_mismatch' }]);
  });

  it('unknown evidence E999 -> unknown_evidence', () => {
    const { store } = setup();
    const claim = { text: 'Liquidity is $5.', figures: [{ value: 5, evidence: 'E999' as const }] };
    const r = verifyReport(draft({ findings: [claim] }), store);
    expect(r.rejected).toMatchObject([{ claim: claim.text, reason: 'unknown_evidence' }]);
  });

  it('unresolvable path -> unknown_evidence', () => {
    const { store, e1 } = setup();
    const claim = { text: 'x', figures: [{ value: 1, evidence: e1, path: 'nope' }] };
    expect(verifyReport(draft({ findings: [claim] }), store).rejected[0].reason).toBe('unknown_evidence');
  });

  it('text number "$180K" with no figure -> unbacked_number', () => {
    const { store } = setup();
    const claim = { text: 'Dev sold $180K.', figures: [] };
    const r = verifyReport(draft({ findings: [claim] }), store);
    expect(r.rejected).toMatchObject([{ claim: claim.text, reason: 'unbacked_number' }]);
  });

  it('rejections carry an internal detail: the offending number as written, or the evidence reference', () => {
    const { store, e1 } = setup();
    const detailOf = (c: { text: string; figures: Figure[] }) => verifyReport(draft({ findings: [c] }), store).rejected[0]?.detail;
    expect(detailOf({ text: 'Top holder owns 5.7% of supply.', figures: [{ value: 5.7, evidence: e1, path: 'usd' }] })).toBe(`${e1}.usd`);
    expect(detailOf({ text: 'Top holder owns 5.7% of supply (E1).', figures: [] })).toBe('5.7%');
    expect(detailOf({ text: 'Dev sold $180K.', figures: [] })).toBe('$180K');
    expect(detailOf({ text: 'See (E999).', figures: [] })).toBe('E999');
    expect(detailOf({ text: 'Liquidity is $1.32M.', figures: [{ value: 1_320_000, evidence: e1, path: 'usd' }] })).toBe(`${e1}.usd`);
  });

  it('"38%" matches pct figure 38 (percent-unit evidence) via path', () => {
    const { store, e2 } = setup();
    const claim = { text: 'Top holders own 38%.', figures: [{ value: 38, evidence: e2, path: 'share', unit: 'pct' as const }] };
    const r = verifyReport(draft({ keyPoints: [claim] }), store);
    expect(r.keyPoints).toEqual([claim]);
    expect(r.rejected).toEqual([]);
  });

  it('small counter "3 wallets" allowed without figure (claim cites an inline id)', () => {
    const { store } = setup();
    const claim = { text: '3 wallets sold in 2026 (E1).', figures: [] };
    expect(verifyReport(draft({ findings: [claim] }), store).findings).toEqual([claim]);
  });

  it('priority: unknown_evidence beats value_mismatch beats unbacked_number', () => {
    const { store, e1 } = setup();
    const bad = { value: 9_999_999, evidence: e1, path: 'usd' };
    const r = verifyReport(
      draft({
        findings: [
          { text: 'a $77K', figures: [bad, { value: 1, evidence: 'E999' }] },
          { text: 'b $77K', figures: [bad] },
        ],
      }),
      store,
    );
    expect(r.rejected.map((x) => x.reason)).toEqual(['unknown_evidence', 'value_mismatch']);
  });

  it('text rounding: "$1.2M" matches figure 1,234,567 via halfUnit', () => {
    const store = new EvidenceStore();
    const id = store.add('t', 'l', { v: 1_234_567 });
    const claim = { text: 'About $1.2M.', figures: [{ value: 1_234_567, evidence: id, path: 'v' }] };
    expect(verifyReport(draft({ findings: [claim] }), store).findings).toHaveLength(1);
  });

  it('ISO date and time in text are exempt; E2 is not a number', () => {
    const { store } = setup();
    const claim = { text: 'On 2026-12-01 at 14:00 UTC, see E2.', figures: [] };
    expect(verifyReport(draft({ findings: [claim] }), store).findings).toHaveLength(1);
  });

  it('agent event with mismatching figure is dropped and listed in rejected', () => {
    const { store, e1 } = setup();
    const trades = store.add('t', 'trades', { items: [{ at: '2026-12-01T00:00:00Z' }] });
    const base = { at: '2026-12-01T00:00:00Z', kind: 'liquidity_drop' as const, magnitude: 1_200_000, evidence: [trades] };
    const r = verifyReport(
      draft({
        agentEvents: [
          { ...base, summary: 'Liquidity fell to $5M.', figures: [{ value: 5_000_000, evidence: e1, path: 'usd' }] },
          { ...base, summary: 'Liquidity is $1.2M.', figures: [{ value: 1_200_000, evidence: e1, path: 'usd' }, { value: 1_200_000, evidence: e1, path: 'usd' }] },
        ],
      }),
      store,
      undefined,
      NOW,
    );
    expect(r.rejected).toMatchObject([{ claim: 'Liquidity fell to $5M.', reason: 'value_mismatch' }]);
    expect(r.agentEvents).toHaveLength(1);
    expect(r.agentEvents[0]).toMatchObject({ origin: 'agent', evidence: [e1] }); // the figures' evidence
    expect(r.agentEvents[0]).not.toHaveProperty('figures');
  });

  it('summary with unverified number is withheld; backed by verified figures passes', () => {
    const { store, e1 } = setup();
    const bad = verifyReport(draft({ summary: 'Dev sold $180K.' }), store);
    expect(bad.summary).toBe(SUMMARY_WITHHELD);
    expect(bad.rejected).toMatchObject([{ claim: 'Dev sold $180K.', reason: 'unbacked_number' }]);
    const ok = verifyReport(
      draft({
        summary: 'Liquidity is $1.2M.',
        findings: [{ text: 'Liquidity $1.2M.', figures: [{ value: 1_200_000, evidence: e1, path: 'usd' }] }],
      }),
      store,
    );
    expect(ok.summary).toBe('Liquidity is $1.2M.');
  });
});

describe('verifyReport, whyLevel', () => {
  it('checks the plain-language reason like any claim: backed sentences stay, a wrong figure or advice is dropped and listed', () => {
    const { store, e1, e2 } = setup();
    const good = { text: 'Only $1.2M sits in the pools, so one big sale moves the price a lot.', figures: [{ value: 1_200_000, evidence: e1, path: 'usd' }] };
    const wrong = { text: 'The largest holders own 60% of supply.', figures: [{ value: 60, evidence: e2, path: 'share', unit: 'pct' as const }] };
    const advice = { text: `You should sell while liquidity is $1.2M.`, figures: [{ value: 1_200_000, evidence: e1, path: 'usd' }] };
    const r = verifyReport(draft({ whyLevel: [good, wrong, advice] }), store, undefined, NOW, 'High');
    expect(r.whyLevel).toEqual([good]);
    expect(r.rejected.map((x) => x.reason).sort()).toEqual(['advice', 'value_mismatch']);
  });

  it('a stated level must match the computed one; a draft without whyLevel gives an empty list', () => {
    const { store, e1 } = setup();
    const c = { text: 'The risk level is low because liquidity is $1.2M.', figures: [{ value: 1_200_000, evidence: e1, path: 'usd' }] };
    expect(verifyReport(draft({ whyLevel: [c] }), store, undefined, NOW, 'Critical').rejected[0].reason).toBe('level_conflict');
    expect(verifyReport(draft(), store).whyLevel).toEqual([]);
    expect(reportDraftSchema.safeParse({ ...draft(), keyPoints: draft().keyPoints }).success).toBe(false); // keyPoints still needs 3
  });
});

describe('verifier regressions', () => {
  const one = (text: string, value: number, v: unknown, unit?: 'pct') => {
    const store = new EvidenceStore();
    const id = store.add('t', 'x', { v });
    return verifyReport(draft({ findings: [{ text, figures: [{ value, evidence: id, path: 'v', ...(unit ? { unit } : {}) }] }] }), store);
  };
  // number parsing only: the summary path applies the same number rules but not the citation rule
  const bare = (text: string) => verifyReport(draft({ summary: text }), new EvidenceStore());

  it('$1.2 vs evidence 0.012 is rejected (no x100 without unit)', () => {
    expect(one('Price is $1.2.', 1.2, 0.012).rejected[0]?.reason).toBe('value_mismatch');
  });
  it('pct figure -26 vs evidence -26 accepted', () => {
    expect(one('Down -26%.', -26, -26, 'pct').rejected).toEqual([]);
  });
  it('pct figure matched by a non-% text number is rejected', () => {
    expect(one('Holds 38 of supply.', 38, 38, 'pct').rejected[0]?.reason).toBe('unbacked_number');
  });
  it('pct 50 vs evidence 0.5 is rejected (no x100)', () => {
    expect(one('Dev holds 50%.', 50, 0.5, 'pct').rejected[0]?.reason).toBe('value_mismatch');
  });
  it('"38%" backed by a non-pct figure 38 is rejected', () => {
    expect(one('Holds 38%.', 38, 38).rejected[0]?.reason).toBe('unbacked_number');
  });
  it('spaced/plural suffixes and units are not exempt', () => {
    for (const t of ['5 K', '5 M', '5 B', '5 millions', '5 thousands', '5 %', '5 percent', '5 pct', '5 bps', '5 mil', '5 Mio', '5 hundred', '5\u00d7', '5 x']) {
      expect(bare(`Holds ${t} now.`).rejected[0]?.reason, t).toBe('unbacked_number');
    }
    expect(extractNumbers('5 hundred and 5 Mio and 5 bps')).toEqual([500, 5e6, 5]);
  });
  it('ratios and fractions are not exempt; times only with UTC/am/pm or "at "', () => {
    for (const t of ['Split 60:40.', 'Ratio 1/2.', 'Ratio 3/4.', 'Ratio 3:2.']) expect(bare(t).rejected[0]?.reason, t).toBe('unbacked_number');
    expect(bare('At 14:00 UTC and at 09:30, 3:15 pm.').rejected).toEqual([]);
  });
  it('year needs context before and punctuation/month after', () => {
    expect(bare('Held by 2050 wallets.').rejected[0]?.reason).toBe('unbacked_number');
    expect(bare('Seen in 2050 wallets.').rejected[0]?.reason).toBe('unbacked_number');
    expect(bare('In 2024, the pool grew.').rejected).toEqual([]);
    expect(bare('Dec 31, 2025.').rejected[0]?.reason).toBe('unbacked_number');
    expect(bare('On 2025-12-31 it ended.').rejected).toEqual([]);
    expect(bare('Held by 2050-odd wallets.').rejected[0]?.reason).toBe('unbacked_number');
  });
  it('month-day and month-named words do not exempt numbers', () => {
    for (const t of ['In May 25 wallets dumped.', 'Dev may 20 sell.']) expect(bare(t).rejected[0]?.reason, t).toBe('unbacked_number');
  });
  it('unit variants and non-allowlisted nouns need backing', () => {
    for (const t of ['5 percentage points', '5 per cent', '5 bln', '5 bil', '5 tn', '5 basis points', 'Up 5 times', '5 Ks', '5', '5.', '5 days']) {
      expect(bare(`Moved ${t}`).rejected[0]?.reason, t).toBe('unbacked_number');
    }
    for (const t of ['5 wallets', '10 Holders', '2 txs', '1 address', '3 exchanges']) expect(bare(`Saw ${t} today.`).rejected, t).toEqual([]);
  });
  it('time strip validates ranges and is case-insensitive', () => {
    for (const t of ['Split at 60:40.', 'Sold at 99:99.']) expect(bare(t).rejected[0]?.reason, t).toBe('unbacked_number');
    expect(bare('Sold AT 14:00, then 9:30 PM and 18:00 utc.').rejected).toEqual([]);
  });
  it('compound magnitudes multiply', () => {
    expect(extractNumbers('5 hundred thousand')).toEqual([500000]);
    expect(extractNumbers('5 thousand million')).toEqual([5e9]);
    expect(extractNumbers('2 bln, 3 bil, 4 tn')).toEqual([2e9, 3e9, 4e12]);
  });
  it('window whitelist is case-insensitive', () => {
    expect(bare('24H volume rose.').rejected).toEqual([]);
  });
  it('standard windows in words are exempt like 24h / 7d (case-insensitive, hyphen form)', () => {
    for (const t of ['Holders fell over 7 days.', 'Volume in 24 hours was high.', 'The 24-hour move and the 7-day trend.', 'Within 1 hour and 6 HOURS and 14 days and 30 Days.', 'A 1-hour candle.']) {
      expect(bare(t).rejected, t).toEqual([]);
    }
  });
  it('wallet addresses (full and shortened) are identifiers, not numbers', () => {
    const full = 'DEVWalletPlaceholderAddressXyzAbcDefGhJkLmNpQrStUvWx'.slice(0, 44);
    expect(full).toHaveLength(44);
    for (const t of ['9tH2..amAp sold dust.', 'FkaL…3MZp sold dust.', 'FkaL...3MZp sold dust.', `Wallet ${full} sold dust.`, 'Wallet 4Nd1..9xKq (E1) sold dust.']) {
      expect(bare(t).rejected, t).toEqual([]);
    }
  });
  it('numbers next to an address are still checked; digit ranges are not addresses', () => {
    for (const t of ['9tH2..amAp sold 1.2M.', 'FkaL…3MZp sold $5.19K.', 'The range 12..34 holds.', 'Between 12...34 wallets.', 'ab..cd1234567890.', 'It rose 5k..9k.', 'From $2M...3M.', 'Between 125k..375k.', 'About 3x...then flat.', 'Sold 25k...and left.', 'Range 5K..9M.', 'Worth 2bn...3bn.', 'Up 5%...10%.', 'About 1m..2m units.', `${'1'.repeat(40)} units.`]) {
      expect(bare(t).rejected[0]?.reason, t).toBe('unbacked_number');
    }
  });
  it('other durations and look-alikes still need a figure', () => {
    for (const t of ['Holders fell over 6 days.', 'Within 58 minutes.', 'Over about 6.8 days.', 'Over 3 days.', 'In 2 hours.', 'Over 16 hours.', 'Over 1.6 hours.', 'Over 27 days.', 'Over 24 hoursx.', 'Over 7 daysago.', 'It fell over 17 days.']) {
      expect(bare(t).rejected[0]?.reason, t).toBe('unbacked_number');
    }
  });
  it('word magnitudes are unbacked', () => {
    expect(bare('Dev holds 5 million tokens.').rejected[0]?.reason).toBe('unbacked_number');
    expect(bare('Raised 3bn.').rejected[0]?.reason).toBe('unbacked_number');
    expect(extractNumbers('5 million and 2 billion and 3mm')).toEqual([5e6, 2e9, 3e6]);
  });
  it('the prompt\'s rounding examples verify; one significant digit does not', () => {
    for (const t of ['About $1.77M.', 'About $1.8M.', 'About $1,767,861.', 'About $1,768K.']) expect(one(t, 1_767_861, 1_767_861).rejected, t).toEqual([]);
    expect(one('About $2M.', 1_767_861, 1_767_861).rejected[0]?.reason).toBe('unbacked_number');
    expect(one('Owns 47.5%.', 47.4754, 47.4754, 'pct').rejected).toEqual([]);
    expect(one('Owns 47%.', 47.4754, 47.4754, 'pct').rejected).toEqual([]);
    expect(one('Ratio 3.4x.', 3.4171, 3.4171).rejected).toEqual([]);
  });
  it('halfUnit is capped: "$1M" vs 510K rejected; "$1.2M" vs 1.234M accepted', () => {
    expect(one('About $1M.', 510_000, 510_000).rejected[0]?.reason).toBe('unbacked_number');
    expect(one('About $1.2M.', 1_234_000, 1_234_000).rejected).toEqual([]);
  });
  it('years need context; "2050 holders" unbacked, "since 2021" exempt', () => {
    expect(bare('Only 2050 holders remain.').rejected[0]?.reason).toBe('unbacked_number');
    expect(bare('Active since 2021.').rejected).toEqual([]);
    expect(bare('Launched in Dec 2023, and Q1 2024.').rejected).toEqual([]);
  });
  it('glued and leading-dot numbers are extracted', () => {
    expect(extractNumbers('USD180K')).toEqual([180000]);
    expect(extractNumbers('x100 pump')).toEqual([100]);
    expect(extractNumbers('top100')).toEqual([100]);
    expect(extractNumbers('$.5M')).toEqual([500000]);
    expect(extractNumbers('.180K')).toEqual([180]);
    expect(extractNumbers('12,34')).toEqual([12, 34]);
  });
  it('window tokens: 24h exempt, 72h needs backing', () => {
    expect(bare('24h volume rose.').rejected).toEqual([]);
    expect(bare('72h volume rose.').rejected[0]?.reason).toBe('unbacked_number');
  });
  it('11 wallets, 10%, $5 and 2101 are not exempt', () => {
    for (const t of ['11 wallets sold.', 'Down 10%.', 'Costs $5.', 'In 2101 it ends.']) {
      expect(bare(t).rejected[0]?.reason).toBe('unbacked_number');
    }
  });
});

describe('citations (spec §6.1 step 5)', () => {
  it('a claim with no figures and no inline evidence id is rejected as no_evidence', () => {
    const { store } = setup();
    const claim = { text: 'The contract is audited and the team is doxxed.', figures: [] };
    const r = verifyReport(draft({ keyPoints: [claim], findings: [claim] }), store);
    expect(r.keyPoints).toEqual([]);
    expect(r.findings).toEqual([]);
    expect(r.rejected).toEqual([
      { claim: claim.text, reason: 'no_evidence' },
      { claim: claim.text, reason: 'no_evidence' },
    ]);
  });

  it('a qualitative claim citing a known inline id is kept', () => {
    const { store, e1 } = setup();
    const claim = { text: `Mint authority is revoked (${e1}).`, figures: [] };
    expect(verifyReport(draft({ findings: [claim] }), store).findings).toEqual([claim]);
  });

  it('an inline id that is not in the store rejects the claim as unknown_evidence', () => {
    const { store, e1 } = setup();
    const claim = { text: 'Liquidity is $1.2M (E1, E77).', figures: [{ value: 1_200_000, evidence: e1, path: 'usd' }] };
    expect(verifyReport(draft({ findings: [claim] }), store).rejected).toMatchObject([{ claim: claim.text, reason: 'unknown_evidence' }]);
  });

  it('an id-only parenthetical does not break year/count exemptions', () => {
    const { store } = setup();
    for (const text of ['Launched in 2024 (E1).', 'Saw 3 wallets (E1, E2) sell.']) {
      expect(verifyReport(draft({ findings: [{ text, figures: [] }] }), store).rejected, text).toEqual([]);
    }
  });

  it('the summary does not need its own citation', () => {
    const { store } = setup();
    const r = verifyReport(draft({ summary: 'Concentration drives the risk.' }), store);
    expect(r.summary).toBe('Concentration drives the risk.');
    expect(r.rejected).toEqual([]);
  });

  it('agent events with an unknown inline id are rejected', () => {
    const { store, e1 } = setup();
    const ev = {
      at: '2026-12-01T00:00:00Z',
      kind: 'liquidity_drop' as const,
      magnitude: 1_200_000,
      evidence: [],
      summary: 'Liquidity is $1.2M (E55).',
      figures: [{ value: 1_200_000, evidence: e1, path: 'usd' }],
    };
    expect(verifyReport(draft({ agentEvents: [ev] }), store, 0.02, NOW).rejected).toMatchObject([{ claim: ev.summary, reason: 'unknown_evidence' }]);
  });
});

describe('non-ASCII digits and spaces (T7-6/7)', () => {
  const withFig = (text: string, value: number) => {
    const store = new EvidenceStore();
    const id = store.add('t', 'x', { v: value });
    return verifyReport(draft({ findings: [{ text, figures: [{ value, evidence: id, path: 'v' }] }] }), store);
  };

  it('NBSP / narrow NBSP before a suffix keeps the unit: "$5 M" is not backed by figure 5', () => {
    for (const sp of ['\u00a0', '\u202f', '\u2009']) {
      expect(withFig(`Liquidity is $5${sp}M.`, 5).rejected[0]?.reason, JSON.stringify(sp)).toBe('unbacked_number');
    }
    // and it does back the real magnitude
    expect(withFig('Liquidity is $5\u00a0M.', 5_000_000).rejected).toEqual([]);
  });

  it('full-width digits are normalized, verified, and stored in normalized form', () => {
    const r = withFig('Liquidity is $\uff11.\uff12M.', 1_200_000);
    expect(r.rejected).toEqual([]);
    expect(r.findings[0].text).toBe('Liquidity is $1.2M.');
    expect(withFig('Dev sold $\uff11\uff18\uff10K.', 5).rejected[0]?.reason).toBe('unbacked_number');
  });

  it('Arabic-Indic digits (not folded by NFKC) are rejected as unbacked_number', () => {
    expect(withFig('Dev sold \u0663 times $5.', 5).rejected[0]?.reason).toBe('unbacked_number');
  });

  it('the summary is stored normalized', () => {
    const store = new EvidenceStore();
    const r = verifyReport(draft({ summary: 'Risk\u00a0is high.' }), store);
    expect(r.summary).toBe('Risk is high.');
  });
});

describe('extractNumbers', () => {
  it('extractNumbers("$1.2M, 38%, 4,200 and -26%") deep-equals [1200000, 38, 4200, -26]', () => {
    expect(extractNumbers('$1.2M, 38%, 4,200 and -26%')).toEqual([1200000, 38, 4200, -26]);
  });
  it('handles K, x and U+2212 minus', () => {
    expect(extractNumbers('180K and 3.5x and −26%')).toEqual([180000, 3.5, -26]);
  });
  it('does not parse dates, times or evidence ids', () => {
    expect(extractNumbers('2026-12-01 14:00 UTC E12 pool')).toEqual([]);
  });
});

describe('reportDraftSchema', () => {
  const c = { text: 't', figures: [] };
  const base = { summary: 'One. Two. Three.', keyPoints: [c, c, c], findings: [], agentEvents: [] };
  it('accepts 3 sentences, rejects 4 and wrong keyPoints count', () => {
    expect(reportDraftSchema.safeParse(base).success).toBe(true);
    expect(reportDraftSchema.safeParse({ ...base, summary: 'A. B. C. D.' }).success).toBe(false);
    expect(reportDraftSchema.safeParse({ ...base, keyPoints: [c] }).success).toBe(false);
  });
  it('does not split sentences on decimals', () => {
    expect(reportDraftSchema.safeParse({ ...base, summary: 'Up 1.2x. Down 3.5x. Flat 0.5x.' }).success).toBe(true);
  });
});

describe('agent event time and magnitude', () => {
  const ev = (over: Record<string, unknown> = {}) => {
    const { store, e1 } = setup();
    // a recorded time at the event's own time: these tests are about the window and the magnitude
    const at = typeof over.at === 'string' ? over.at : '2026-12-05T10:00:00Z';
    const times = store.add('t', 'trades', { items: [{ at }] });
    const e = {
      at: '2026-12-05T10:00:00Z',
      kind: 'large_sell' as const,
      magnitude: 1_200_000,
      summary: 'Big sell.',
      evidence: [e1, times],
      figures: [{ value: 1_200_000, evidence: e1, path: 'usd' }],
      ...over,
    };
    return verifyReport(draft({ agentEvents: [e] }), store, undefined, NOW);
  };
  const rejectedAs = (r: ReturnType<typeof ev>) => {
    expect(r.agentEvents).toEqual([]);
    return r.rejected.map((x) => x.reason);
  };

  it('accepts a valid event (magnitude within tol of a figure, at inside the window)', () => {
    expect(ev({ magnitude: 1_210_000 }).agentEvents).toHaveLength(1);
    expect(ev({ at: '2026-12-06T12:59:00Z' }).agentEvents).toHaveLength(1);
    expect(ev({ at: '2026-11-07T12:00:01Z' }).agentEvents).toHaveLength(1);
    expect(ev({ at: '2026-12-05T10:00:00.000+02:00' }).agentEvents).toHaveLength(1);
  });
  it('rejects a non-ISO or unparseable at', () => {
    for (const at of ['yesterday', 'Dec 5 2026', '2026-13-45T00:00:00Z', '2026-12-05', '1764928800000']) {
      expect(rejectedAs(ev({ at }))).toEqual(['invalid_event']);
    }
  });
  it('rejects at older than 30 days or more than 1 hour ahead', () => {
    expect(rejectedAs(ev({ at: '2026-11-06T11:59:00Z' }))).toEqual(['invalid_event']);
    expect(rejectedAs(ev({ at: '2026-12-06T13:01:00Z' }))).toEqual(['invalid_event']);
  });
  it('rejects a magnitude that matches no figure', () => {
    expect(rejectedAs(ev({ magnitude: 99 }))).toEqual(['invalid_event']);
  });
  it('rejects an event without figures, magnitude 0 included', () => {
    // no figures and no inline id: the citation rule fires first
    expect(rejectedAs(ev({ figures: [], magnitude: 0 }))).toEqual(['no_evidence']);
    // citing an inline id still needs a figure for the magnitude
    expect(rejectedAs(ev({ figures: [], magnitude: 0, summary: 'Big sell (E1).' }))).toEqual(['invalid_event']);
    expect(rejectedAs(ev({ figures: [], magnitude: 5, summary: 'Big sell (E1).' }))).toEqual(['invalid_event']);
  });
  it('claim checks take priority over event checks', () => {
    expect(rejectedAs(ev({ at: 'bad', figures: [{ value: 5, evidence: 'E1', path: 'usd' }], magnitude: 5 }))).toEqual(['value_mismatch']);
  });
});

describe('isEmptyReport', () => {
  const claim = { text: 'x', figures: [] };
  const base = { summary: SUMMARY_WITHHELD, keyPoints: [], findings: [], agentEvents: [], rejected: [] };
  it('is true only when the summary was withheld and nothing else survived', () => {
    expect(isEmptyReport(base)).toBe(true);
    expect(isEmptyReport({ ...base, summary: 'Low activity.' })).toBe(false);
    expect(isEmptyReport({ ...base, keyPoints: [claim] })).toBe(false);
    expect(isEmptyReport({ ...base, findings: [claim] })).toBe(false);
  });
});

describe('tone: advice and stated levels (deterministic, whatever the prompt said)', () => {
  const { store, e1 } = setup();
  const cited = (text: string) => ({ text: `${text} (${e1})`, figures: [] });
  const run = (texts: string[], level?: Parameters<typeof verifyReport>[4], summary = 'Pool data below.') =>
    verifyReport(draft({ summary, keyPoints: texts.map(cited) }), store, undefined, NOW, level);

  it('advice is rejected', () => {
    for (const t of ['Avoid this token.', 'Do not buy this token.', 'You should sell now.', 'We recommend caution here.', 'This is a good investment.', 'It is safe to buy.', 'A strong buy at this level.', 'Worth buying on the dip.']) {
      expect(run([t], 'High').rejected[0]?.reason, t).toBe('advice');
    }
  });

  it('accusations are rejected; data words are not', () => {
    for (const t of ['The developer ran a scam.', 'This looks like a rug pull.', 'The team rugged holders.', 'Fraudulent liquidity moves.', 'The deployer stole funds.', 'An exit scam pattern.']) {
      expect(run([t], 'High').rejected[0]?.reason, t).toBe('accusation');
    }
    for (const t of ['A pump and dump in the main pool.', 'Liquidity dropped sharply.', 'The developer wallet sold heavily.', 'Scamper is not a word here.']) {
      expect(run([t], 'High').rejected, t).toEqual([]);
    }
  });

  it('a stated overall level must match the computed one; none at all when Not rated', () => {
    expect(run(['This token is low risk.'], 'High').rejected[0]).toMatchObject({ reason: 'level_conflict', detail: 'This token is low risk' });
    expect(run(['A high-risk token by its holders.'], 'Medium').rejected[0]?.reason).toBe('level_conflict');
    expect(run(['The risk level is critical.'], 'Critical').rejected).toEqual([]);
    expect(run(['The risk level is high.'], 'Not rated').rejected[0]?.reason).toBe('level_conflict');
    expect(run(['This token looks safe.'], 'Low').rejected[0]?.reason).toBe('level_conflict');
    for (const t of ['This token carries low risk.', 'Risk is low overall.', 'Risk level: Low.', 'The overall risk is low.']) {
      expect(run([t], 'High').rejected[0]?.reason, t).toBe('level_conflict');
      expect(run([t], 'Low').rejected, t).toEqual([]);
    }
  });

  it('facts about one signal, sells and holders are not levels or advice', () => {
    const facts = [
      'Liquidity is low compared with its value.',
      'A wallet sold a large share.',
      'Holders sold into the pump.',
      'The developer wallet still holds tokens.',
      'Concentration is high.',
      'The top 10 holders could sell into thin liquidity.',
      'Large holders could exit at any time.',
      'The large sell signal fired in the last 24h.',
      'It is safe to say most volume came from one wallet.',
      'The token is low on liquidity.',
      'The token remains high in holder concentration.',
      'Sell pressure grew after the listing.',
      'The risk level shown above comes from the signals.',
    ];
    expect(run(facts, 'Medium').rejected).toEqual([]);
  });

  it('the summary is withheld when it gives advice or the wrong level', () => {
    expect(run([], 'High', 'Overall low risk; holders seem calm.').summary).toBe(SUMMARY_WITHHELD);
    expect(run([], 'High', 'Pool activity is quiet.').summary).toBe('Pool activity is quiet.');
  });
});

describe('years vs quantities', () => {
  const bare = (text: string) => verifyReport(draft({ summary: text }), new EvidenceStore());
  it('"by 2050", "from 2050" or "until 2050" ending a sentence are quantities and need a figure', () => {
    expect(bare('Holder count fell by 2050.').rejected[0]?.reason).toBe('unbacked_number');
    expect(bare('Holders rose from 2050.').rejected[0]?.reason).toBe('unbacked_number');
    expect(bare('Active since 2021.').rejected).toEqual([]);
    expect(bare('In 2024, the pool grew.').rejected).toEqual([]);
  });
});

describe('agent event dates come from the data', () => {
  const at = '2026-12-05T10:00:00Z';
  const event = (evidence: EvidenceId[], figureEv: EvidenceId) => ({
    at,
    kind: 'large_sell' as const,
    magnitude: 50_000,
    summary: 'A large sell (E1).',
    evidence,
    figures: [{ value: 50_000, evidence: figureEv, path: 'usd' }],
  });
  const run = (value: unknown, cite: 'figure' | 'evidence' = 'figure') => {
    const store = new EvidenceStore();
    const amount = store.add('t', 'sell', { usd: 50_000 });
    const record = store.add('t', 'trades', value);
    const e = cite === 'figure' ? event([], amount) : event([record], amount);
    if (cite === 'figure') e.figures.push({ value: 50_000, evidence: record, path: 'usd' });
    return verifyReport(draft({ agentEvents: [e] }), store, undefined, NOW);
  };

  it('kept when a cited record has a time within a day (ISO "at" or epoch ms "t")', () => {
    expect(run({ usd: 50_000, items: [{ at: '2026-12-05T02:00:00Z' }] }).agentEvents).toHaveLength(1);
    expect(run({ items: [{ t: Date.parse('2026-12-04T12:00:00Z') }] }, 'evidence').agentEvents).toHaveLength(1);
  });

  it('dropped when the cited data has no time near it, or no time at all', () => {
    expect(run({ usd: 50_000, items: [{ at: '2026-11-20T10:00:00Z' }] }).rejected[0]?.reason).toBe('invalid_event');
    expect(run({ usd: 50_000 }).rejected[0]?.reason).toBe('invalid_event');
  });
});
