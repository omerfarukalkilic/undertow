import { describe, expect, it, vi } from 'vitest';
import type { TokenSnapshot } from '@/lib/collect';
import { EvidenceStore } from '@/lib/evidence';

// The default Anthropic client must fit inside the 300 s route: bounded timeout, at most one retry.
const h = vi.hoisted(() => ({ opts: [] as unknown[] }));
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = {
      create: async () => ({
        id: 'm',
        type: 'message',
        role: 'assistant',
        content: [{ type: 'tool_use', id: 't1', name: 'submit_report', input: { summary: 'x', keyPoints: [], findings: [], agentEvents: [] } }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    };
    constructor(o: unknown) {
      h.opts.push(o);
    }
  },
}));
vi.mock('@/lib/env', () => ({ getEnv: () => ({ ANTHROPIC_MODEL: 'claude-opus-5-5', ANTHROPIC_API_KEY: 'k' }) }));

import { runAgent } from './run';

describe('default Anthropic client', () => {
  it('is created with timeout 90 s and maxRetries 1', async () => {
    const snapshot = { mint: 'M', name: 'T', symbol: 'T', pools: [], availability: {} } as unknown as TokenSnapshot;
    await runAgent({ snapshot, signals: [], level: 'Low', events: [], store: new EvidenceStore() });
    expect(h.opts).toHaveLength(1);
    expect(h.opts[0]).toMatchObject({ timeout: 90_000, maxRetries: 1 });
  });
});
