import type { Metadata } from 'next';
import Link from 'next/link';
import { CaseCards } from '@/components/case-cards';
import { CASES } from '@/fixtures/cases';

export const metadata: Metadata = { title: 'Case files' };

export default function CasesPage() {
  return (
    <div className="space-y-6 case-page">
      <div className="space-y-2">
        <h1 className="page-title">Case files</h1>
        <p className="page-lead">
          Real Solana tokens, analysed by Undertow and archived as the analysis came out: the timeline, the AI report and any claims the
          verifier rejected. Each shows what the data showed at that time and never judges anyone&apos;s intent. For how often the levels
          are right across 300 tokens, see{' '}
          <Link href="/calibration" className="text-accent underline underline-offset-2">
            Are the signals right?
          </Link>
        </p>
      </div>
      <CaseCards cases={CASES} headingLevel="h2" />
    </div>
  );
}
