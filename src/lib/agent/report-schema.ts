import { z } from 'zod';
import type { EvidenceId } from '@/lib/evidence';
import type { EventKind, TimelineEvent } from '@/lib/signals/events';

/*
 * Report draft schema (brief, Task 7). The agent loop (Task 9) parses model output with reportDraftSchema;
 * verifyReport (src/lib/verify.ts) then takes the already-typed draft and drops unverifiable claims.
 * Agent event kinds reuse the code EventKind set (Omit<TimelineEvent,'origin'> forces it), no 'other' kind added.
 */

const EVENT_KINDS = [
  'liquidity_drop',
  'holder_drop',
  'holder_spike',
  'large_sell',
  'repeated_sells',
  'volume_spike',
  'pump_dump',
  'new_pool_drain',
  'dev_sell',
] as const satisfies readonly EventKind[];

const evidenceId = z.custom<EvidenceId>((v) => typeof v === 'string' && /^E[1-9]\d*$/.test(v), 'invalid evidence id');

export const figureSchema = z.object({
  value: z.number().finite(),
  evidence: evidenceId,
  path: z.string().optional(),
});

export const claimSchema = z.object({
  text: z.string().min(1),
  figures: z.array(figureSchema),
});

// Sentence = text up to a terminator that is followed by whitespace/end, so decimals like "1.2" do not split.
const sentenceCount = (s: string) => s.trim().split(/(?<=[.!?])\s+/).filter(Boolean).length;

export const reportDraftSchema = z.object({
  summary: z
    .string()
    .min(1)
    .refine((s) => sentenceCount(s) <= 3, 'summary must be at most 3 sentences'),
  keyPoints: z.array(claimSchema).length(3),
  findings: z.array(claimSchema),
  agentEvents: z.array(
    z.object({
      at: z.string().min(1),
      kind: z.enum(EVENT_KINDS),
      magnitude: z.number().finite(),
      summary: z.string().min(1),
      evidence: z.array(evidenceId),
      figures: z.array(figureSchema),
    }),
  ),
});

export type Figure = z.infer<typeof figureSchema>;
export type Claim = z.infer<typeof claimSchema>;
export type ReportDraft = z.infer<typeof reportDraftSchema>;
export type AgentEventDraft = Omit<TimelineEvent, 'origin'> & { figures: Figure[] };

export type RejectReason = 'unknown_evidence' | 'value_mismatch' | 'unbacked_number';

export interface VerifiedReport {
  summary: string;
  keyPoints: Claim[];
  findings: Claim[];
  agentEvents: TimelineEvent[];
  rejected: Array<{ claim: string; reason: RejectReason }>;
}
