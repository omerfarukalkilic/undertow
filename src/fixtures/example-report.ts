import 'server-only';
import type { AnalysisResult } from '@/lib/analyze';
import { ohlcvResponse } from '@/lib/coingecko/schemas';
import hours from '../../tests/fixtures/jup.ohlcv_hour.json';
import report from './analysis-jup.json';

// Restore the archived hourly series that was abbreviated in the small dev fixture.
const snapshot = report as unknown as AnalysisResult;
const candles = ohlcvResponse.parse(hours);
export const exampleReport: AnalysisResult = {
  ...snapshot,
  timeline: snapshot.timeline.map(event => {
    if (event.kind !== 'volume_spike') return event;
    const candle = candles.find(c => c.t === Date.parse(event.at));
    if (!candle || event.magnitude <= 0) return event;
    return { ...event, details: { hourlyUsd: candle.volumeUsd, medianUsd: candle.volumeUsd / event.magnitude } };
  }),
  evidence: snapshot.evidence.map(e => e.source === 'coingecko:pool_ohlcv' && e.label.startsWith('Hourly OHLCV of top pool ')
    ? { ...e, value: { items: candles } } : e),
};
