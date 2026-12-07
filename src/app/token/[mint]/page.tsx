import { isAddress } from "@solana/kit";
import type { Metadata } from "next";
import { Suspense } from "react";
import { LinkButton } from "@/components/button";
import { Notice } from "@/components/notice";
import { AnalysisRunner } from "@/components/report/analysis-runner";
import { ReportSkeleton } from "@/components/report/analysis-states";
import { shortAddress } from "@/lib/format";

// the mint in the tab title, so several open reports can be told apart (no fetch: the name comes with the report)
export async function generateMetadata({ params }: PageProps<"/token/[mint]">): Promise<Metadata> {
  const { mint } = await params;
  return { title: isAddress(mint) ? `Token ${shortAddress(mint)}` : "Token analysis" };
}

// The mint is runtime data (not known at build): the static shell is the skeleton, the runner streams in.
export default function TokenPage({ params }: PageProps<"/token/[mint]">) {
  return (
    <Suspense fallback={<ReportSkeleton />}>
      <Report params={params} />
    </Suspense>
  );
}

async function Report({ params }: Pick<PageProps<"/token/[mint]">, "params">) {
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
  return <AnalysisRunner mint={mint} />;
}
