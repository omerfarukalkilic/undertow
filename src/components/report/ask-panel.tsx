'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { EvidenceTags, evidenceAnchor } from '@/components/evidence-tag';
import { Button } from '@/components/button';
import { Notice } from '@/components/notice';
import { useWalletContext } from '@/components/wallet-provider';
import type { AskAnswer, AskDeclined } from '@/lib/agent/ask';
import { MAX_QUESTION_CHARS } from '@/lib/agent/prompt';
import { askReport, type AskTarget } from '@/lib/api-client';
import { utcLong } from '@/lib/format';
import { REJECT_LABEL } from '@/lib/labels';
import { ProseWithEvidence, notInline } from './prose';
import { EvidenceValue } from './sections';

const SUGGESTIONS = ['Why is the risk level what it is?', 'What did the wallets that sold the most do?', 'Is the pool’s liquidity locked?'];

// fixed copy, written by code: a declined question gets no model text
const DECLINED_TEXT: Record<AskDeclined, string> = {
  advice: 'Undertow does not give buy, sell or hold advice or price predictions. Ask about what happened to the token instead.',
  off_topic: 'That question is not about this token’s data, so it was not answered.',
  no_data: 'The data behind this report cannot answer that question.',
};

type State =
  | { kind: 'idle' }
  | { kind: 'asking' }
  | { kind: 'answer'; question: string; answer: AskAnswer; quota: { used: number; limit: number } }
  | { kind: 'error'; title: string; text: string };

function failureText(kind: string): { title: string; text: string } {
  switch (kind) {
    case 'unauthorized':
      return { title: 'Sign in to ask', text: 'Questions need a signed-in wallet. Use Sign in at the top of the page, then ask again.' };
    case 'quota':
      return { title: 'Daily questions used', text: 'You have used today’s questions (Free 3, Pro 20). They reset at 00:00 UTC.' };
    case 'budget':
      return { title: 'AI capacity used for today', text: 'The daily AI budget is used up, so no question was run and nothing was counted. Try again tomorrow.' };
    case 'upstream':
      return { title: 'No answer this time', text: 'The AI agent did not return an answer. Nothing was counted against your questions. Try again in a minute.' };
    case 'not_found':
      return { title: 'Report not available', text: 'This report is no longer cached. Open the token again to load or run it, then ask.' };
    case 'rate_limited':
      return { title: 'Too many requests', text: 'Wait a minute, then ask again.' };
    case 'invalid':
      return { title: 'Question not accepted', text: `Write a question of 3 to ${MAX_QUESTION_CHARS} characters.` };
    case 'network':
      return { title: 'Connection problem', text: 'The request did not reach the server. Check your connection and try again.' };
    default:
      return { title: 'Something went wrong', text: 'The question could not be answered. Try again later.' };
  }
}

/** Ask the report agent one question; its answer goes through the same verifier as the report. */
export function AskPanel({ target, evidenceIds }: { target: AskTarget; evidenceIds: ReadonlySet<string> }) {
  const { session } = useWalletContext();
  const [question, setQuestion] = useState('');
  const [state, setState] = useState<State>({ kind: 'idle' });
  const inputId = useId();
  const hintId = useId();
  const asking = state.kind === 'asking';
  const resultRef = useRef<HTMLDivElement>(null);
  // the textarea stays focusable while asking (readOnly, not disabled); the result takes focus when it arrives
  useEffect(() => {
    if (state.kind === 'answer' || state.kind === 'error') resultRef.current?.focus();
  }, [state]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const q = question.trim();
    if (q.length < 3 || asking) return;
    setState({ kind: 'asking' });
    const r = await askReport(target, q);
    if (r.kind === 'ok') setState({ kind: 'answer', question: q, answer: r.answer, quota: r.quota });
    else setState({ kind: 'error', ...failureText(r.kind) });
  };

  return (
    <section aria-labelledby="ask-h" className="ask-panel space-y-4">
      <div>
        <h2 id="ask-h" className="text-lg font-semibold">
          Ask about this report
        </h2>
        <p id={hintId} className="mt-1 text-sm text-muted">
          An AI agent answers from this report’s evidence and can fetch a little more from CoinGecko. Every number is checked against its
          source, and claims that fail are dropped. Free 3 questions a day, Pro 20. No advice, only what the data shows.
        </p>
      </div>

      <form onSubmit={submit} className="space-y-3">
        <label htmlFor={inputId} className="sr-only">
          Your question
        </label>
        <textarea
          id={inputId}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={MAX_QUESTION_CHARS}
          rows={2}
          aria-describedby={hintId}
          placeholder={session ? 'For example: did the developer wallet sell before the drop?' : 'Sign in to ask a question'}
          disabled={!session}
          readOnly={asking}
          className="w-full resize-y rounded-md border border-border bg-surface px-3 py-2 text-base placeholder:text-muted focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:text-muted"
        />
        <div className="flex flex-wrap items-center gap-2">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              disabled={!session || asking}
              onClick={() => setQuestion(s)}
              className="min-h-8 rounded-full border border-rule px-3 text-sm text-muted hover:border-border hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
            >
              {s}
            </button>
          ))}
          <span className="ml-auto font-mono text-xs text-muted" aria-hidden="true">
            {question.length}/{MAX_QUESTION_CHARS}
          </span>
          <Button type="submit" variant="primary" disabled={!session || asking || question.trim().length < 3}>
            {asking ? 'Checking the data…' : 'Ask'}
          </Button>
        </div>
        {!session && <p className="text-sm text-muted">Sign in with your wallet (top right) to ask. Reading this report stays free.</p>}
      </form>

      {/* only a short status is announced; the answer itself is read when focus moves to it */}
      <p aria-live="polite" className="text-sm text-muted">
        {asking ? 'The agent is reading the evidence; this can take up to a minute.' : state.kind === 'answer' ? 'Answer ready.' : ''}
      </p>
      <div ref={resultRef} tabIndex={-1} className="focus:outline-none">
        {state.kind === 'error' && (
          <Notice tone="error" title={state.title}>
            {state.text}
          </Notice>
        )}
        {state.kind === 'answer' && <AnswerView {...state} evidenceIds={evidenceIds} />}
      </div>
    </section>
  );
}

function AnswerView({ question, answer, quota, evidenceIds }: { question: string; answer: AskAnswer; quota: { used: number; limit: number }; evidenceIds: ReadonlySet<string> }) {
  // new evidence the tools fetched for this answer is listed below it, so its tags have a target
  const ids = new Set([...evidenceIds, ...answer.evidence.map((e) => e.id)]);
  return (
    <div className="ask-answer space-y-3">
      <p className="text-sm text-muted">
        <span className="sr-only">Question: </span>“{question}”
      </p>
      {answer.declined ? (
        <p>{DECLINED_TEXT[answer.declined]}</p>
      ) : answer.claims.length ? (
        <ul className="list-disc space-y-2 pl-5">
          {answer.claims.map((c, i) => (
            <li key={i} className="break-words">
              <ProseWithEvidence text={c.text} evidenceIds={ids} /> <EvidenceTags ids={notInline(c.figures.map((f) => f.evidence), c.text)} />
            </li>
          ))}
        </ul>
      ) : (
        <p>No part of the answer passed verification, so none of it is shown. The question still counted; try asking it more narrowly.</p>
      )}

      {answer.rejected.length > 0 && (
        <details>
          <summary className="inline-flex min-h-8 cursor-pointer items-center text-sm text-accent">
            {answer.rejected.length} {answer.rejected.length === 1 ? 'claim' : 'claims'} dropped by the verifier
          </summary>
          <ul className="mt-2 space-y-2 text-sm">
            {answer.rejected.map((r, i) => (
              <li key={i}>
                <p className="break-words">“{r.claim}”</p>
                <p className="text-muted">Reason: {REJECT_LABEL[r.reason] ?? r.reason}</p>
              </li>
            ))}
          </ul>
        </details>
      )}

      {answer.evidence.length > 0 && (
        <details open>
          <summary className="inline-flex min-h-8 cursor-pointer items-center text-sm text-accent">Evidence fetched for this answer ({answer.evidence.length})</summary>
          <p className="mt-1 text-sm text-muted">Fetched when you asked, so it can be newer than the report above.</p>
          <ol className="mt-2">
            {answer.evidence.map((e) => (
              <li key={e.id} id={evidenceAnchor(e.id)} tabIndex={-1} className="evidence-entry -mx-2 rounded-md border-b border-rule px-2 py-3 last:border-b-0">
                <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="font-mono text-sm font-semibold">{e.id}</span>
                  <span className="min-w-0 break-words">{e.label}</span>
                </p>
                <p className="flex flex-wrap gap-x-3 font-mono text-xs text-muted">
                  <span>{e.source}</span>
                  {/* fetched now, not when the report was made: the time says so */}
                  <span>
                    fetched <time dateTime={e.fetchedAt}>{utcLong(e.fetchedAt)}</time>
                  </span>
                </p>
                <EvidenceValue value={e.value} />
              </li>
            ))}
          </ol>
        </details>
      )}

      <p className="font-mono text-xs text-muted">
        {quota.used} of {quota.limit} questions used today
        {answer.trace.length > 0 && ` · ${answer.trace.length} data ${answer.trace.length === 1 ? 'call' : 'calls'}`}
      </p>
    </div>
  );
}
