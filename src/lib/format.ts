// Display helpers for the UI. Pure and isomorphic: no Date.now(), no locale-dependent output.

/** "DezX…B263": first 4 and last 4 characters; short inputs are returned unchanged. */
export function shortAddress(a: string, head = 4, tail = 4): string {
  return a.length <= head + tail + 1 ? a : `${a.slice(0, head)}…${a.slice(-tail)}`;
}

/** Compact USD: $950, $41.2K, $3.19M, $1.42B. Non-finite values render as an em dash. */
export function formatUsd(v: number): string {
  if (!Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  const unit = (n: number, s: string) => `${sign}$${Number((abs / n).toFixed(abs / n >= 100 ? 0 : abs / n >= 10 ? 1 : 2))}${s}`;
  if (abs >= 1e9) return unit(1e9, 'B');
  if (abs >= 1e6) return unit(1e6, 'M');
  if (abs >= 1e3) return unit(1e3, 'K');
  return `${sign}$${abs >= 1 ? Math.round(abs) : Number(abs.toPrecision(2))}`;
}

/** Token amount with up to 4 significant decimals, grouped with commas (fixed en-US so server and client agree). */
export function formatAmount(v: number): string {
  if (!Number.isFinite(v)) return '—';
  return v.toLocaleString('en-US', { maximumFractionDigits: v >= 1 ? 2 : 6 });
}

const pad = (n: number) => String(n).padStart(2, '0');

/** ISO time -> "12-01 14:00" in UTC (the caller labels the column "UTC"). Unparseable input is returned as-is. */
export function utcShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** ISO time -> "2026-12-06 13:00 UTC". */
export function utcLong(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getUTCFullYear()}-${utcShort(iso)} UTC`;
}

/** Evidence values as indented JSON, cut at `max` characters so huge payloads (OHLCV lists) stay readable. */
export function evidenceJson(value: unknown, max = 6000): { text: string; truncated: boolean; length: number } {
  let text: string;
  try {
    text = JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    text = String(value);
  }
  return text.length > max ? { text: text.slice(0, max), truncated: true, length: text.length } : { text, truncated: false, length: text.length };
}
