import { CASES, caseBySlug } from '@/fixtures/cases';
import { FOOTNOTE, OG_CONTENT_TYPE, OG_SIZE, renderCard, reportCard } from '@/lib/og/card';

export const alt = 'Undertow case file';
export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;

export function generateStaticParams() {
  return CASES.map((c) => ({ slug: c.slug }));
}

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const c = caseBySlug((await params).slug);
  if (!c) return new Response('Not found', { status: 404 });
  return renderCard(reportCard(c.result, `Case file, archived ${c.result.generatedAt.slice(0, 10)} · ${FOOTNOTE}`, c.headline));
}
