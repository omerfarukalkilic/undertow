// Runs the real analysis pipeline for each case and writes the result to src/fixtures/cases/<slug>.json.
// Real CoinGecko, Solana RPC and Anthropic calls (about $0.015 per case on Haiku). See vitest.capture.config.mts.
import { writeFileSync, mkdirSync } from 'node:fs';
import { it } from 'vitest';
import { generateKeyPairSigner } from '@solana/kit';
import { analyzeToken } from '@/lib/analyze';
import { MemoryKV } from '@/lib/store/kv';

// pool token ids ("solana_<mint>") trip gitleaks' generic-api-key rule; nothing in a stored result reads them
const stripTokenIds = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(stripTokenIds) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'baseTokenId' && k !== 'quoteTokenId').map(([k, x]) => [k, stripTokenIds(x)])) : v;

const CASES = (process.env.CASES ?? '').split(',').filter(Boolean).map((pair) => {
  const [slug, mint] = pair.split(':');
  return { slug, mint };
});

it('captures case reports', async () => {
  mkdirSync('src/fixtures/cases', { recursive: true });
  const wallet = (await generateKeyPairSigner()).address;
  for (const c of CASES) {
    const kv = new MemoryKV();
    const out = await analyzeToken(c.mint, { kv, wallet, plan: 'pro' });
    const r = out.result;
    if (out.status !== 200 || !r) {
      console.log(`${c.slug}: status ${out.status}`);
      continue;
    }
    const stored = { ...r, evidence: r.evidence.map((e) => ({ ...e, value: stripTokenIds(e.value) })) };
    writeFileSync(`src/fixtures/cases/${c.slug}.json`, JSON.stringify(stored, null, 1) + '\n');
    const rep = r.report;
    console.log(
      JSON.stringify({
        slug: c.slug,
        level: r.level,
        timeline: r.timeline.map((e) => `${e.kind}@${e.at.slice(5, 16)}:${e.origin}`),
        reportError: r.reportError ?? null,
        keyPoints: rep?.keyPoints.length ?? 0,
        findings: rep?.findings.length ?? 0,
        agentEvents: rep?.agentEvents.length ?? 0,
        rejected: rep?.rejected.map((x) => x.reason) ?? [],
        summary: rep?.summary ?? null,
      }),
    );
  }
});
