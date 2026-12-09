'use client';

import Link from 'next/link';
import { type CSSProperties, type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react';
import { LevelBadge } from '@/components/level-badge';
import { type DepthScene, SCENE_H } from '@/lib/depth-scene';
import { utcLong } from '@/lib/format';

const pct = (n: number) => Math.round(n).toLocaleString('en-US') + '%';
const hours = (n: number) => `${Number.isInteger(Math.round(n * 10) / 10) ? Math.round(n) : (Math.round(n * 10) / 10).toFixed(1)} hours`;
const SEV_LABEL = { medium: 'Medium', high: 'High', critical: 'Critical' } as const;

/**
 * Home hero: an archived case shown as surface (the price people saw, up to its peak) and depth (what the data recorded
 * underneath). "Look underneath" draws the fall and lowers the events to depths set by their severity. Every figure and
 * label comes from the case (lib/depth-scene); the page passes the search box in.
 * `scenes` is the same case at several widths, narrowest first. The scene's height follows the viewport height (it must
 * fit the first screen), so on a wide, short screen the narrow scene leaves empty margins; after mount the widest scene
 * that still fits beside the copy is used. The server renders the narrowest.
 */
export function DepthHero({ scenes, slug, archivedAt, search }: { scenes: DepthScene[]; slug: string; archivedAt: string; search: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState(0);
  const ref = useRef<HTMLElement>(null);
  const id = useId();
  const deepId = `${id}-deep`;
  const s = scenes[pick];
  const fogLeft = ((s.peak.x + 8) / s.width) * 100;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const choose = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const cs = getComputedStyle(el);
      const inner = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      // scene height = viewport height - 120px (as in the CSS), a 64px gap, and at least 34rem left for the copy
      const room = inner - 64 - 34 * rem - 8;
      const h = window.innerHeight - 120;
      let i = 0;
      if (window.matchMedia('(min-width:1024px)').matches) scenes.forEach((sc, k) => { if ((h * sc.width) / SCENE_H <= room) i = k; });
      setPick(i);
    };
    choose();
    const ro = new ResizeObserver(choose);
    ro.observe(el);
    window.addEventListener('resize', choose);
    return () => { ro.disconnect(); window.removeEventListener('resize', choose); };
  }, [scenes]);

  return (
    <section ref={ref} className="depth-hero" data-open={open || undefined} aria-labelledby={`${id}-h`} style={{ '--sw': s.width } as CSSProperties}>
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
        <svg viewBox={`0 0 ${s.width} ${SCENE_H}`} role="img" aria-label={`Hourly price of ${s.name ?? s.symbol}, log scale${open ? ', with the recorded events below it by severity' : ', up to its peak'}`}>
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
          <rect className="depth-water" x="0" y={s.waterline} width={s.width} height={SCENE_H - s.waterline} rx="12" fill={`url(#${id}-deep)`} />
          <line className="depth-line" x1="0" x2={s.width} y1={s.waterline} y2={s.waterline} />
          <path className="depth-volume" d={s.volume} />
          <g className="depth-below">
            {s.lanes.map((l) => (
              <g key={l.severity} className={`depth-lane depth-${l.severity}`}>
                <line x1="72" x2={s.width} y1={l.y} y2={l.y} />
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
            <li key={c.events[0].kind} className={`depth-card depth-${c.severity}`} style={{ left: `${c.left}%`, top: `${c.top}%`, '--cw': `${(s.cardShare * 100).toFixed(2)}%` } as CSSProperties}>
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
