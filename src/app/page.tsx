import Link from 'next/link';
import { ReportView } from '@/components/report/report-view';
import { SearchBox } from '@/components/search-box';
import { exampleReport } from '@/fixtures/example-report';

export default function Home() {
  return <>
    <section className="home-intro" aria-labelledby="home-h">
      <div>
        <h1 id="home-h">Is this Solana token risky? See why.</h1>
        <p>
          Token Risk Agent reads a token&apos;s pools, trades and holders from CoinGecko and checks its mint and freeze authority on
          Solana. Code sets the risk level; an AI agent writes up what happened, and every number it cites is checked against the
          source records. It never tells you to buy or sell.
        </p>
      </div>
      <SearchBox />
    </section>
    <p className="home-example">
      Below: an archived example investigation of Jupiter (JUP). <Link href="/example">Open it on its own page</Link>
    </p>
    <ReportView result={exampleReport} archived preview />
  </>;
}
