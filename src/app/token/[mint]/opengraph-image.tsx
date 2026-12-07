import { isAddress } from '@solana/kit';
import { connection } from 'next/server';
import { readCachedAnalysis } from '@/lib/analyze';
import { shortAddress } from '@/lib/format';
import { FOOTNOTE, OG_CONTENT_TYPE, OG_SIZE, renderCard, reportCard } from '@/lib/og/card';
import { getKV } from '@/lib/store/kv';

export const alt = 'Undertow token risk report';
export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;

// Reads the cached report only: sharing a link never starts an analysis (no quota, no LLM cost). No cache, or no KV: a
// generic card for the mint.
export default async function Image({ params }: { params: Promise<{ mint: string }> }) {
  await connection();
  const { mint } = await params;
  if (!isAddress(mint)) return renderCard({ title: 'Token report', subtitle: 'Solana', lines: [], footnote: FOOTNOTE });
  const cached = await readCachedAnalysis(mint, getKV()).catch(() => null);
  if (!cached) {
    return renderCard({ title: `Token ${shortAddress(mint)}`, subtitle: 'Solana token risk report', lines: ['Open the link to see what happened to this token, with sources.'], footnote: FOOTNOTE });
  }
  return renderCard(reportCard(cached, `Generated ${cached.generatedAt.slice(0, 10)} · ${FOOTNOTE}`));
}
