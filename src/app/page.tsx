import Link from 'next/link';
import { CaseCards } from '@/components/case-cards';
import { ReportView } from '@/components/report/report-view';
import { SearchBox } from '@/components/search-box';
import { CASES } from '@/fixtures/cases';
import { exampleReport } from '@/fixtures/example-report';

export default function Home() {
  return <>
    <section className="home-intro" aria-labelledby="home-h">
      <div>
        <h1 id="home-h">Is this Solana token risky? See why.</h1>
        <p>
          Undertow reads a token&apos;s pools, trades and holders from CoinGecko and checks its mint and freeze authority on
          Solana. Code sets the risk level; an AI agent writes up what happened, and every number it cites is checked against the
          source records. It never tells you to buy or sell.
        </p>
      </div>
      <SearchBox />
    </section>
    <section className="home-cases" aria-labelledby="cases-h">
      <div className="home-cases-head">
        <h2 id="cases-h">Case files</h2>
        <p>
          Real tokens, analysed and archived as the analysis came out, with the claims the verifier rejected. <Link href="/cases" className="text-accent underline underline-offset-2">All case files</Link>
        </p>
      </div>
      <CaseCards cases={CASES} />
    </section>
    <p className="home-example">
      Below: a guided example of the report layout, built on Jupiter (JUP) data with a sample AI report. <Link href="/example">Open it on its own page</Link>
    </p>
    <ReportView result={exampleReport} archived preview />
  </>;
}
