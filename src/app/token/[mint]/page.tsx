import { isAddress } from "@solana/kit";
import type { Metadata } from "next";
import { Suspense } from "react";
import { LinkButton } from "@/components/button";
import { Notice } from "@/components/notice";
import { AnalysisRunner } from "@/components/report/analysis-runner";
import { ReportSkeleton } from "@/components/report/analysis-states";
import { TokenOverview } from "@/components/token-overview";
import { parseRange } from "@/lib/token-overview";
import { shortAddress } from "@/lib/format";

// the mint in the tab title, so several open reports can be told apart (no fetch: the name comes with the report)
export async function generateMetadata({ params }: PageProps<"/token/[mint]">): Promise<Metadata> {
  const { mint } = await params;
  return { title: isAddress(mint) ? `Token ${shortAddress(mint)}` : "Token analysis" };
}

// The mint is runtime data (not known at build): the static shell is the skeleton, the runner streams in.
export default function TokenPage({ params, searchParams }: PageProps<"/token/[mint]">) {
  return (
    <Suspense fallback={<ReportSkeleton />}>
      <Report params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Report({ params, searchParams }: Pick<PageProps<"/token/[mint]">, "params" | "searchParams">) {
  const { mint } = await params;
  if (!isAddress(mint)) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold tracking-tight">Token analysis</h1>
        <Notice tone="error" title="This is not a valid Solana address" actions={<LinkButton href="/">Search by name</LinkButton>}>
          A Solana mint address is 32 to 44 letters and digits. Copy it from the project’s official site or search for the token by name.
        </Notice>
      </div>
    );
  }
  // market numbers and chart stream in on their own; the runner (cached report or Run button) does not wait for them
  const overview = (
    <Suspense fallback={<OverviewSkeleton />}>
      <Overview mint={mint} searchParams={searchParams} />
    </Suspense>
  );
  return <AnalysisRunner mint={mint} overview={overview} />;
}

async function Overview({ mint, searchParams }: { mint: string; searchParams: PageProps<"/token/[mint]">["searchParams"] }) {
  const range = parseRange((await searchParams).range);
  return <TokenOverview mint={mint} range={range} />;
}

function OverviewSkeleton() {
  return (
    <div className="overview" aria-busy="true">
      <p className="text-sm text-muted">Loading market data…</p>
      <div className="price-chart price-chart-loading" />
    </div>
  );
}
