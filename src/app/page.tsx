import Link from 'next/link';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { MarketsTable } from '@/components/markets-table';
import { CaseCards } from '@/components/case-cards';
import { ReportView } from '@/components/report/report-view';
import { DepthHero } from '@/components/depth-hero';
import { SearchBox } from '@/components/search-box';
import { CASES, caseBySlug } from '@/fixtures/cases';
import { type DepthScene, depthScene, SCENE_WIDTHS } from '@/lib/depth-scene';
import { exampleReport } from '@/fixtures/example-report';
import { marketList } from '@/lib/markets';
import { marketRisk } from '@/lib/market-risk';

export default function Home() {
  return <>
    <Hero />
    <section className="home-cases" aria-labelledby="trending-h">
      <div className="home-cases-head">
        <h2 id="trending-h">Trending on Solana</h2>
        <p>
          Right now on CoinGecko, with a quick code-only check. Open one for the full analysis. <Link href="/markets" className="text-accent underline underline-offset-2">All markets</Link>
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted">Loading what is trending…</p>}>
        <TrendingPreview />
      </Suspense>
    </section>
    <section className="home-cases" aria-labelledby="cases-h">
      <div className="home-cases-head">
        <h2 id="cases-h">Case files</h2>
        <p>
          Real tokens, analysed and archived as the analysis came out, with any claims the verifier rejected. <Link href="/cases" className="text-accent underline underline-offset-2">All case files</Link>
        </p>
      </div>
      <CaseCards cases={CASES} />
    </section>
    <section className="home-example" aria-labelledby="example-h">
      <div className="home-cases-head">
        <h2 id="example-h">Example report</h2>
        <p>
          The full report layout, on archived Jupiter (JUP) data with a sample AI report. <Link href="/example">Open it on its own page</Link>
        </p>
      </div>
    </section>
    <ReportView result={exampleReport} archived preview />
  </>;
}

// The hero: one archived case as surface and depth. Falls back to a plain intro if the case ever lacks the data.
const HERO_CASE = 'jesus';
function Hero() {
  const c = caseBySlug(HERO_CASE);
  const scenes = c ? SCENE_WIDTHS.map((w) => depthScene(c.result, w)).filter((x): x is DepthScene => x != null) : [];
  if (!c || !scenes.length) {
    return (
      <section className="home-intro" aria-labelledby="home-h">
        <div>
          <h1 id="home-h">Is this Solana token risky? See why.</h1>
          <p>
            Undertow reads a token&apos;s pools, trades and holders from CoinGecko and checks its mint and freeze authority on Solana. Code sets the
            risk level; an AI agent writes up what happened, and every number it cites is checked against the source records.
          </p>
        </div>
        <SearchBox />
      </section>
    );
  }
  return <DepthHero scenes={scenes} slug={c.slug} archivedAt={c.result.generatedAt} search={<SearchBox />} />;
}

// the five top trending tokens; the page around it stays static, this part streams in per request
async function TrendingPreview() {
  await connection();
  const list = await marketList('trending').catch(() => null);
  if (!list?.rows.length) {
    return (
      <p className="text-sm text-muted">
        The trending list is not available right now. <Link href="/markets" className="text-accent underline underline-offset-2">Open Markets</Link> or search above.
      </p>
    );
  }
  const rows = list.rows.slice(0, 5);
  return <MarketsTable rows={rows} fetchedAt={list.fetchedAt} caption="Top trending Solana tokens" quick={marketRisk(rows.map((r) => r.mint), { cacheKey: 'risk:home' }).catch(() => new Map())} />;
}
