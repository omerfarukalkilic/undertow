import { FOOTNOTE, OG_CONTENT_TYPE, OG_SIZE, renderCard } from '@/lib/og/card';

export const alt = 'Undertow: is this Solana token risky? See why.';
export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;

export default function Image() {
  return renderCard({
    title: 'Is this Solana token risky?',
    subtitle: 'See what happened to it, with every number sourced.',
    lines: ['Code sets the risk level; an AI agent explains it; a verifier drops any claim the data does not back.'],
    footnote: FOOTNOTE,
  });
}
