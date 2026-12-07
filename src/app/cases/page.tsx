import type { Metadata } from 'next';
import { CaseCards } from '@/components/case-cards';
import { CASES } from '@/fixtures/cases';

export const metadata: Metadata = { title: 'Case files' };

export default function CasesPage() {
  return (
    <div className="space-y-6 case-page">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight">Case files</h1>
        <p className="max-w-prose text-muted">
          Real Solana tokens, analysed by Undertow and archived as the analysis came out: the timeline, the AI report and the claims the
          verifier rejected. Each shows what the data showed at that time; none of it says who did what or why.
        </p>
      </div>
      <CaseCards cases={CASES} headingLevel="h2" />
    </div>
  );
}
