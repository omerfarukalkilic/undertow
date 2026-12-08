import { ImageResponse } from 'next/og';
import type { AnalysisResult } from '@/lib/analyze';
import { shortAddress } from '@/lib/format';
import { checkCoverage } from '@/lib/report-state';
import type { RiskLevel } from '@/lib/signals/types';

/*
 * Social preview cards (Open Graph). Only code-computed content goes on a card: the level, and event summaries written
 * by the detection rules. No AI text, so nothing unverified is shared. Colors are hex versions of the app's level tokens.
 */
export const OG_SIZE = { width: 1200, height: 630 };
export const OG_CONTENT_TYPE = 'image/png';

const C = { bg: '#050606', surface: '#0d1110', fg: '#f2f4ef', muted: '#a9b3ae', rule: '#2a3230', accent: '#e6fa71' };
const LEVEL: Record<RiskLevel | 'Not rated', { fg: string; bg: string }> = {
  Low: { fg: '#8ee0b4', bg: '#10291d' },
  Medium: { fg: '#e9e08a', bg: '#2a2a12' },
  High: { fg: '#f4b07a', bg: '#34200f' },
  Critical: { fg: '#f1a3a0', bg: '#3a1517' },
  'Not rated': { fg: C.muted, bg: C.surface },
};
const SEV_RANK: Record<string, number> = { critical: 3, high: 2, medium: 1 };

export interface CardInput {
  title: string;
  subtitle: string;
  level?: RiskLevel | 'Not rated';
  lines: string[];
  footnote: string;
}

/** The card for a report: its level and its two most severe code-detected events (newest first among equals). */
export function reportCard(r: AnalysisResult, footnote: string, headline?: string): CardInput {
  const events = r.timeline
    .filter((e) => e.origin === 'code')
    .sort((a, b) => (SEV_RANK[b.severity ?? ''] ?? 0) - (SEV_RANK[a.severity ?? ''] ?? 0) || Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 2)
    .map((e) => e.summary);
  return {
    title: r.name ?? r.symbol ?? shortAddress(r.mint),
    subtitle: `${r.symbol ?? 'Token'} / Solana · ${shortAddress(r.mint)}`,
    level: checkCoverage(r.signals).rated ? r.level : 'Not rated',
    lines: headline ? [headline] : events.length ? events : ['No incidents in the checked window.'],
    footnote,
  };
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function renderCard({ title, subtitle, level, lines, footnote }: CardInput): ImageResponse {
  const tone = level ? LEVEL[level] : null;
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: C.bg, color: C.fg, padding: '56px 64px', fontSize: 28 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, fontSize: 32, fontWeight: 600 }}>
            <svg width="72" height="38" viewBox="0 0 60 32">
              <path d="M1 28 23 3c8-7 14 16 23 10L59 3 39 27C30 34 22 10 13 20Z" fill={C.accent} />
              <path d="M17 15c9-7 15 10 23 5M21 11c8-5 15 10 23 5" fill="none" stroke={C.bg} strokeWidth="2" />
            </svg>
            Undertow
          </div>
          {tone && level && (
            <div style={{ display: 'flex', padding: '10px 22px', borderRadius: 8, background: tone.bg, color: tone.fg, fontSize: 30, fontWeight: 700, letterSpacing: 1 }}>
              {level === 'Not rated' ? 'NOT RATED' : `${level.toUpperCase()} RISK`}
            </div>
          )}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', marginTop: 56, gap: 8 }}>
          <div style={{ fontSize: 76, fontWeight: 700, letterSpacing: -2, lineHeight: 1.05 }}>{clip(title, 32)}</div>
          <div style={{ fontSize: 30, color: C.muted }}>{clip(subtitle, 70)}</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 40, flexGrow: 1 }}>
          {lines.slice(0, 2).map((l, i) => (
            <div key={i} style={{ display: 'flex', gap: 16, fontSize: 30, lineHeight: 1.35 }}>
              <div style={{ width: 6, background: C.accent, borderRadius: 3, flexShrink: 0 }} />
              <div style={{ display: 'flex' }}>{clip(l, 130)}</div>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', borderTop: `1px solid ${C.rule}`, paddingTop: 22, fontSize: 22, color: C.muted }}>{footnote}</div>
      </div>
    ),
    OG_SIZE,
  );
}

export const FOOTNOTE = 'Risk signals, not financial advice · Level computed by Undertow · Data by CoinGecko API';
