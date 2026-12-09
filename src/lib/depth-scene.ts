import type { AnalysisResult } from '@/lib/analyze';
import type { EventKind, TimelineEvent } from '@/lib/signals/events';
import type { RiskLevel, Severity } from '@/lib/signals/types';
import { smoothPath } from '@/lib/smooth-path';

/*
 * The home page's "surface and depth" scene, built from one archived case. Pure: no I/O, no clock.
 * Above the waterline: the top pool's hourly close, log scale, as a trader saw it; split at the pump-and-dump peak.
 * Below it: the case's code events, each hanging from its hour on the price line down to a depth set by its severity
 * (medium shallow, critical deepest). Only figures from the case itself are used: the price and volume come from its
 * hourly OHLCV evidence, every label is the event's own summary, and the big numbers are the pump_dump event's details.
 * Coordinates are in a viewBox (width x SCENE_H) so the SVG scales uniformly; cards are placed in % of the same box.
 * The height is fixed; the width is a parameter, so a wide screen gets a longer time axis instead of empty margins.
 */

/** the default (narrowest) scene width; wider ones keep the same height and stretch the time axis */
export const SCENE_W = 760;
/** widths the page renders for, narrowest first */
export const SCENE_WIDTHS = [760, 960, 1200, 1500] as const;
export const SCENE_H = 720;
const WATERLINE = 330;
const SURFACE_TOP = 24;
const SURFACE_BOTTOM = WATERLINE - 16;
// lanes far enough apart that a two-event card in one lane clears the next lane's cards
const DEPTH: Record<DeepSeverity, number> = { medium: 400, high: 540, critical: 645 };
const LEFT = 120; // room for the depth gauge labels
/** width of an event card as a share of the default scene; in scene units it is the same at every width */
export const CARD_SHARE = 0.34;
const CARD_W = CARD_SHARE * SCENE_W;

export type DeepSeverity = 'medium' | 'high' | 'critical';
const RANK: Record<Severity, number> = { none: 0, low: 1, medium: 2, high: 3, critical: 4 };

export interface SceneEvent {
  at: string;
  kind: EventKind;
  severity: DeepSeverity;
  summary: string;
  /** on the price line at the event's hour */
  x: number;
  surfaceY: number;
  /** its depth lane */
  depthY: number;
}

export interface SceneCard {
  severity: DeepSeverity;
  /** left edge and top in % of the scene */
  left: number;
  top: number;
  events: SceneEvent[];
}

export interface DepthScene {
  /** viewBox width; the height is always SCENE_H */
  width: number;
  /** an event card's width as a share of this scene */
  cardShare: number;
  name: string | null;
  symbol: string | null;
  level: RiskLevel | null;
  waterline: number;
  rise: string;
  fall: string;
  /** closed shapes under rise and fall, down to the waterline */
  riseArea: string;
  fallArea: string;
  volume: string;
  peak: { x: number; y: number; at: string };
  lanes: Array<{ severity: DeepSeverity; y: number }>;
  events: SceneEvent[];
  cards: SceneCard[];
  /** code events recorded for the case, of any severity (the scene shows the worst of each kind, pump_dump as the surface) */
  recorded: number;
  risePct: number;
  dropPct: number;
  dropHours: number;
  /** hours from pool creation to the peak, when the case recorded a new_pool_drain */
  poolAgeHours: number | null;
}

type Hour = { t: number; close: number; volumeUsd: number };

function hourly(result: AnalysisResult): Hour[] {
  const v = result.evidence.find((e) => e.source === 'coingecko:pool_ohlcv' && e.label.startsWith('Hourly OHLCV of top pool '))?.value;
  if (!v || typeof v !== 'object' || !('items' in v) || !Array.isArray(v.items)) return [];
  return (v.items as Array<Partial<Hour>>)
    .filter((h): h is Hour => Number.isFinite(h.t) && Number.isFinite(h.close) && (h.close ?? 0) > 0 && Number.isFinite(h.volumeUsd))
    .sort((a, b) => a.t - b.t);
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * The worst code event of each kind, severity medium and above, in time order. pump_dump is left out: the surface itself
 * shows it (the peak and the two big figures come from it).
 */
export function deepEvents(timeline: readonly TimelineEvent[]): TimelineEvent[] {
  const worst = new Map<EventKind, TimelineEvent>();
  for (const e of timeline) {
    if (e.origin !== 'code' || e.kind === 'pump_dump' || RANK[e.severity ?? 'none'] < RANK.medium) continue;
    const prev = worst.get(e.kind);
    if (!prev || RANK[e.severity!] > RANK[prev.severity!] || (e.severity === prev.severity && e.magnitude > prev.magnitude)) worst.set(e.kind, e);
  }
  return [...worst.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** estimated card height per event line block, in scene units (a card is ~2 lines of text plus its time) */
export const CARD_ENTRY_H = 62;
const CARD_PAD_H = 14;
const GAP = 0.02;
/** the depth gauge's labels sit left of this many scene units; a moved card never covers them */
const LANE_LABELS = 80;

/** A card's box in scene fractions: [left, top, right, bottom]. */
export function cardBox(c: SceneCard, width: number = SCENE_W): [number, number, number, number] {
  const top = c.top / 100;
  return [c.left / 100, top, c.left / 100 + CARD_W / width, top + (c.events.length * CARD_ENTRY_H + CARD_PAD_H) / SCENE_H];
}
const hits = (a: number[], b: number[]) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/**
 * One card per cluster: events in the same lane whose cards would overlap share a card, so an event never moves to
 * another depth to make room. A card sits right of its first event (left of it near the right edge); if it would cover
 * a card of another lane, it moves to the other side of its event when that side is free and inside the scene.
 */
export function placeCards(events: readonly SceneEvent[], width: number = SCENE_W): SceneCard[] {
  const share = CARD_W / width, gap = (GAP * SCENE_W) / width;
  const right = (x: number) => x / width + gap;
  const left = (x: number) => x / width - gap - share;
  const first = (x: number) => (right(x) + share > 1 ? left(x) : right(x));
  const cards: SceneCard[] = [];
  for (const e of events) {
    const at = first(e.x);
    const hit = cards.find((c) => c.severity === e.severity && Math.abs(c.left / 100 - at) < share + gap);
    if (hit) hit.events.push(e);
    else cards.push({ severity: e.severity, left: r1(at * 100), top: r1(((e.depthY - 14) / SCENE_H) * 100), events: [e] });
  }
  for (const c of cards) {
    const others = cards.filter((o) => o !== c && o.severity !== c.severity);
    const box = (k: SceneCard) => cardBox(k, width);
    if (!others.some((o) => hits(box(c), box(o)))) continue;
    const x = c.events[0].x;
    const alt = c.left / 100 === r1(right(x) * 100) / 100 ? left(x) : right(x);
    const moved = { ...c, left: r1(alt * 100) };
    if (alt >= LANE_LABELS / width && alt + share <= 1 && !others.some((o) => hits(box(moved), box(o)))) c.left = moved.left;
  }
  return cards;
}

/** null when the case has no hourly prices or no pump_dump event to split the surface at. */
export function depthScene(result: AnalysisResult, width: number = SCENE_W): DepthScene | null {
  const RIGHT = width - 16;
  const hours = hourly(result);
  const pump = result.timeline.find((e) => e.kind === 'pump_dump' && e.origin === 'code' && e.details);
  if (hours.length < 3 || !pump?.details) return null;
  const t0 = hours[0].t, t1 = hours.at(-1)!.t;
  const logs = hours.map((h) => Math.log(h.close));
  const lo = Math.min(...logs), hi = Math.max(...logs);
  const vmax = Math.max(...hours.map((h) => h.volumeUsd), 1);
  const X = (t: number) => LEFT + ((RIGHT - LEFT) * (Math.min(t1, Math.max(t0, t)) - t0)) / (t1 - t0 || 1);
  const Y = (close: number) => SURFACE_BOTTOM - ((SURFACE_BOTTOM - SURFACE_TOP) * (Math.log(close) - lo)) / (hi - lo || 1);
  const pts = hours.map((h) => [X(h.t), Y(h.close)] as const);
  const at = (iso: string) => {
    const t = Date.parse(iso);
    const i = hours.findIndex((h) => h.t >= t);
    return i < 0 ? hours.length - 1 : i;
  };
  const peakI = at(pump.at);
  const area = (p: ReadonlyArray<readonly [number, number]>) => `${smoothPath(p)}L${r1(p.at(-1)![0])} ${SURFACE_BOTTOM}L${r1(p[0][0])} ${SURFACE_BOTTOM}Z`;
  const rise = pts.slice(0, peakI + 1), fall = pts.slice(peakI);
  const volume = smoothPath(hours.map((h) => [X(h.t), WATERLINE + 8 + 34 * Math.sqrt(h.volumeUsd / vmax)] as const));

  const events: SceneEvent[] = deepEvents(result.timeline).map((e) => {
    const i = at(e.at);
    const severity = e.severity as DeepSeverity;
    return { at: e.at, kind: e.kind, severity, summary: e.summary, x: r1(pts[i][0]), surfaceY: r1(pts[i][1]), depthY: DEPTH[severity] };
  });
  const drain = result.timeline.find((e) => e.kind === 'new_pool_drain' && e.origin === 'code');
  return {
    width,
    cardShare: CARD_W / width,
    name: result.name,
    symbol: result.symbol ?? null,
    level: result.level,
    waterline: WATERLINE,
    rise: smoothPath(rise),
    fall: smoothPath(fall),
    riseArea: area(rise),
    fallArea: fall.length > 1 ? area(fall) : '',
    volume,
    peak: { x: r1(pts[peakI][0]), y: r1(pts[peakI][1]), at: pump.at },
    lanes: (['medium', 'high', 'critical'] as const).map((severity) => ({ severity, y: DEPTH[severity] })),
    events,
    cards: placeCards(events, width),
    recorded: result.timeline.filter((e) => e.origin === 'code').length,
    risePct: pump.details.risePct,
    dropPct: pump.details.dropPct,
    dropHours: pump.details.durationHours,
    poolAgeHours: drain?.details?.ageHours ?? null,
  };
}
