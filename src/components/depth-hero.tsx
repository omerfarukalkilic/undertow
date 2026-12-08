'use client';

import Link from 'next/link';
import { type ReactNode, useId, useState } from 'react';
import { LevelBadge } from '@/components/level-badge';
import { type DepthScene, SCENE_H, SCENE_W } from '@/lib/depth-scene';
import { utcLong } from '@/lib/format';

const pct = (n: number) => Math.round(n).toLocaleString('en-US') + '%';
const hours = (n: number) => `${Number.isInteger(Math.round(n * 10) / 10) ? Math.round(n) : (Math.round(n * 10) / 10).toFixed(1)} hours`;
const SEV_LABEL = { medium: 'Medium', high: 'High', critical: 'Critical' } as const;

/**
 * Home hero: an archived case shown as surface (the price people saw, up to its peak) and depth (what the data recorded
 * underneath). "Look underneath" draws the fall and lowers the events to depths set by their severity. Every figure and
 * label comes from the case (lib/depth-scene); the page passes the search box in.
 */
export function DepthHero({ scene, slug, archivedAt, search }: { scene: DepthScene; slug: string; archivedAt: string; search: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const deepId = `${id}-deep`;
  const s = scene;
  const fogLeft = ((s.peak.x + 8) / SCENE_W) * 100;
  return (
    <section className="depth-hero" data-open={open || undefined} aria-labelledby={`${id}-h`}>
      <div className="depth-copy">
        <h1 id={`${id}-h`}>
          The chart shows the surface. <em>Undertow shows the current.</em>
        </h1>
        <p className="depth-kicker">
          Real Solana token · <b>{s.name ?? s.symbol}</b> · archived <time dateTime={archivedAt}>{archivedAt.slice(0, 10)}</time>
        </p>
        <div aria-live="polite">
          <p className={open ? 'depth-big depth-big-down' : 'depth-big'}>{open ? `−${pct(s.dropPct)}` : `+${pct(s.risePct)}`}</p>
          <p className="depth-sub">
            {open ? (
              <>
                from the peak; the rise and fall took {hours(s.dropHours)}.<br />
                <span>Underneath: {s.recorded} recorded events.</span>
              </>
            ) : (
              <>
                {s.poolAgeHours != null ? <>to a peak {hours(s.poolAgeHours)} after the pool opened.</> : <>to a peak.</>}
                <br />
                <span>What was underneath?</span>
              </>
            )}
          </p>
        </div>
        <div className="depth-search">{search}</div>
        <p className="depth-note">Undertow describes risk signals. It never tells you to buy or sell.</p>
        {s.level && (
          <p className="depth-verdict" hidden={!open}>
            <LevelBadge level={s.level} size="sm" />
            <span>
              Code set the level from what sat deepest. <Link href={`/cases/${slug}`}>Open the case file</Link>
            </span>
          </p>
        )}
      </div>

      <div className="depth-scene">
        <svg viewBox={`0 0 ${SCENE_W} ${SCENE_H}`} role="img" aria-label={`Hourly price of ${s.name ?? s.symbol}, log scale${open ? ', with the recorded events below it by severity' : ', up to its peak'}`}>
          <defs>
            <linearGradient id={`${id}-rise`} x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="var(--accent)" stopOpacity=".26" />
              <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
            </linearGradient>
            <linearGradient id={`${id}-fall`} x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="var(--critical-bar)" stopOpacity=".22" />
              <stop offset="1" stopColor="var(--critical-bar)" stopOpacity="0" />
            </linearGradient>
            <linearGradient id={`${id}-deep`} x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="#071a1d" />
              <stop offset="1" stopColor="#030909" />
            </linearGradient>
            <filter id={`${id}-glow`} x="-10%" y="-10%" width="120%" height="120%">
              <feGaussianBlur stdDeviation="6" />
            </filter>
          </defs>
          <rect className="depth-water" x="0" y={s.waterline} width={SCENE_W} height={SCENE_H - s.waterline} rx="12" fill={`url(#${id}-deep)`} />
          <line className="depth-line" x1="0" x2={SCENE_W} y1={s.waterline} y2={s.waterline} />
          <path className="depth-volume" d={s.volume} />
          <g className="depth-below">
            {s.lanes.map((l) => (
              <g key={l.severity} className={`depth-lane depth-${l.severity}`}>
                <line x1="72" x2={SCENE_W} y1={l.y} y2={l.y} />
                <text x="8" y={l.y + 4}>
                  {l.severity}
                </text>
              </g>
            ))}
            {s.events.map((e) => (
              <g key={e.kind} className={`depth-sonar depth-${e.severity}`}>
                <line x1={e.x} x2={e.x} y1={e.surfaceY} y2={e.depthY} />
                <circle cx={e.x} cy={e.surfaceY} r="3.5" />
                <circle cx={e.x} cy={e.depthY} r="5" />
                <circle cx={e.x} cy={e.depthY} r="11" className="depth-ring" />
              </g>
            ))}
          </g>
          <path d={s.riseArea} fill={`url(#${id}-rise)`} />
          <path className="depth-rise-glow" d={s.rise} filter={`url(#${id}-glow)`} />
          <path className="depth-rise" d={s.rise} />
          <g className="depth-after">
            {s.fallArea && <path d={s.fallArea} fill={`url(#${id}-fall)`} />}
            <path className="depth-fall" d={s.fall} pathLength={1} />
          </g>
          <circle className="depth-peak" cx={s.peak.x} cy={s.peak.y} r="6" />
        </svg>

        <p className="depth-teaser" aria-hidden={open}>
          <span aria-hidden="true" />
          {s.recorded} recorded events below the surface
        </p>
        <div className="depth-fog" style={{ left: `${fogLeft}%` }} inert={open}>
          <p>What happened next?</p>
          <small>The hours after the peak, and what the data showed underneath.</small>
          <button type="button" aria-expanded={open} aria-controls={deepId} onClick={() => setOpen(true)}>
            Look underneath
          </button>
        </div>
        <ol id={deepId} className="depth-cards" aria-hidden={!open} aria-label="Recorded events, worst of each kind">
          {s.cards.map((c) => (
            <li key={c.events[0].kind} className={`depth-card depth-${c.severity}`} style={{ left: `${c.left}%`, top: `${c.top}%` }}>
              {c.events.map((e) => (
                <p key={e.kind}>
                  <time dateTime={e.at}>{utcLong(e.at)}</time>
                  <span className="sr-only">{SEV_LABEL[e.severity]}: </span>
                  {e.summary}
                </p>
              ))}
            </li>
          ))}
        </ol>
        <p className="depth-caption" inert={!open}>
          Worst event of each kind. All {s.recorded} are in the <Link href={`/cases/${slug}`}>case file</Link>.
        </p>
      </div>
    </section>
  );
}
