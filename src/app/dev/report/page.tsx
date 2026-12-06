import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DevStates } from "./dev-states";

export const metadata: Metadata = { title: "Dev fixtures", robots: { index: false } };

/*
 * Dev-only fixture gallery: renders every report/search/scan state from src/fixtures without calling any API.
 * Off by default: it exists only under `next dev` (NODE_ENV=development) and 404s in production builds.
 */
export default async function DevReportPage() {
  if (process.env.NODE_ENV === "production") notFound();
  const f = await import("@/fixtures/ui-samples");
  return <DevStates analysis={f.ANALYSIS_JUP} noAi={f.ANALYSIS_NO_AI} search={f.SEARCH_BONK} scan={f.SCAN_SAMPLE} />;
}
