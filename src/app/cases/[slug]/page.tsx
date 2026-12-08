import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ReportSkeleton } from '@/components/report/analysis-states';
import { ReportView } from '@/components/report/report-view';
import { CASES, caseBySlug } from '@/fixtures/cases';

export function generateStaticParams() {
  return CASES.map((c) => ({ slug: c.slug }));
}

export async function generateMetadata({ params }: PageProps<'/cases/[slug]'>): Promise<Metadata> {
  const c = caseBySlug((await params).slug);
  return { title: c ? `${c.result.symbol ?? c.result.name} · Case file` : 'Case file', description: c?.headline };
}

// params are read inside Suspense (cacheComponents); the five slugs are prerendered from generateStaticParams
export default function CasePage({ params }: PageProps<'/cases/[slug]'>) {
  return (
    <Suspense fallback={<ReportSkeleton />}>
      <Case params={params} />
    </Suspense>
  );
}

async function Case({ params }: Pick<PageProps<'/cases/[slug]'>, 'params'>) {
  const c = caseBySlug((await params).slug);
  if (!c) notFound();
  return (
    <div className="space-y-4">
      <p className="home-example case-back">
        <Link href="/cases">All case files</Link> · {c.headline}
      </p>
      <ReportView result={c.result} caseFile ask={{ case: c.slug }} />
    </div>
  );
}
