import { z } from 'zod';
import type { EvidenceId } from '@/lib/evidence';
import { KINDS, type TimelineEvent } from '@/lib/signals/events';

/*
 * Report draft schema (brief, Task 7). The agent loop (Task 9) parses model output with reportDraftSchema;
 * verifyReport (src/lib/verify.ts) then takes the already-typed draft and drops unverifiable claims.
 * Agent event kinds reuse the code EventKind set (KINDS from events.ts), no 'other' kind added.
 */

const evidenceId = z.custom<EvidenceId>((v) => typeof v === 'string' && /^E[1-9]\d*$/.test(v), 'invalid evidence id');

export const figureSchema = z.object({
  value: z.number().finite(),
  evidence: evidenceId,
  path: z.string().optional(),
  // 'pct': value is a percentage; evidence percentages are stored in percent units (3.5 means 3.5%), no x100 conversion.
  // Pairing rule only: a % token in text must match a pct figure and vice versa.
  unit: z.literal('pct').optional(),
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
  // why the fixed level is what it is, in plain words; optional so a draft without it is still a report
  whyLevel: z.array(claimSchema).max(3).optional(),
  findings: z.array(claimSchema),
  agentEvents: z.array(
    z.object({
      at: z.string().min(1),
      kind: z.enum(KINDS),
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

export type RejectReason = 'unknown_evidence' | 'value_mismatch' | 'unbacked_number' | 'invalid_event' | 'no_evidence' | 'advice' | 'level_conflict' | 'accusation';

export interface VerifiedReport {
  summary: string;
  keyPoints: Claim[];
  /** the AI's plain-language reason for the level; absent on reports made before it existed */
  whyLevel?: Claim[];
  findings: Claim[];
  agentEvents: TimelineEvent[];
  /** `detail`: the offending number token or evidence reference; used for the agent feedback round; it is also kept in the cached report and sent to the client. */
  rejected: Array<{ claim: string; reason: RejectReason; detail?: string }>;
}
