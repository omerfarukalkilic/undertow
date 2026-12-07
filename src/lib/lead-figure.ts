/**
 * The figure a report card shows large: the first dollar amount, percentage or multiple written in the claim itself,
 * exactly as written. Only verified claims reach the report, so the figure is one the verifier already matched to its
 * evidence. Bare counts ("Top 10 holders") are skipped: without a unit they do not stand alone. Null when there is none.
 */
const FIGURE = /\$\d[\d,]*(?:\.\d+)?[KMB]?|\d[\d,]*(?:\.\d+)?(?:%|x(?![a-z]))/i;

export function leadFigure(text: string): string | null {
  return text.match(FIGURE)?.[0] ?? null;
}
