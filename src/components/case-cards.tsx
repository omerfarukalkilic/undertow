import Link from 'next/link';
import { LevelBadge } from '@/components/level-badge';
import type { CaseFile } from '@/fixtures/cases';
import { utcLong } from '@/lib/format';

/** Case file cards: real analyses archived with their data; the headline says only what the report's timeline shows. */
export function CaseCards({ cases, headingLevel = 'h3' }: { cases: readonly CaseFile[]; headingLevel?: 'h2' | 'h3' }) {
  const H = headingLevel;
  return (
    <ul className="case-cards">
      {cases.map(({ slug, headline, reference, result }) => (
        <li key={slug} className={reference ? 'case-card case-card-reference' : 'case-card'}>
          <div className="case-card-top">
            <span className="font-mono text-xs text-muted">{reference ? 'Reference' : 'Case file'}</span>
            <LevelBadge level={result.level} size="sm" />
          </div>
          <H className="case-card-title">
            <Link href={`/cases/${slug}`}>
              {result.name ?? result.symbol}
              <span className="text-muted"> · {result.symbol}</span>
            </Link>
          </H>
          <p className="case-card-headline">{headline}</p>
          <p className="font-mono text-xs text-muted">
            Archived <time dateTime={result.generatedAt}>{utcLong(result.generatedAt)}</time>
          </p>
        </li>
      ))}
    </ul>
  );
}
