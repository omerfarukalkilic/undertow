import { LinkButton } from "@/components/button";
import { GlossaryTerm } from "@/components/glossary-term";
import { SearchBox } from "@/components/search-box";

export default function Home() {
  return (
    <div className="space-y-12">
      <section className="space-y-6">
        <div className="space-y-2">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">What happened to this token?</h1>
          <p className="max-w-prose text-lg text-muted">
            Look up a Solana token and get a case file: its risk level, a timeline of events like large sells, and the data behind every
            number.
          </p>
          <p className="max-w-prose text-sm text-muted">
            Underlined terms open a plain-language explanation, for example{" "}
            <GlossaryTerm term="liquidity">liquidity</GlossaryTerm>.
          </p>
        </div>
        <SearchBox />
      </section>

      <section aria-labelledby="wallet-h" className="space-y-3 border-t border-rule pt-8">
        <h2 id="wallet-h" className="text-lg font-semibold">
          Already holding tokens?
        </h2>
        <p className="max-w-prose text-muted">
          Connect your wallet for a free quick check of everything it holds, including who still controls each token’s supply and
          accounts.
        </p>
        <p className="flex flex-wrap gap-x-4 text-sm">
          <span>
            <GlossaryTerm term="mint authority">Mint authority</GlossaryTerm>
          </span>
          <span>
            <GlossaryTerm term="freeze authority">Freeze authority</GlossaryTerm>
          </span>
        </p>
        <LinkButton href="/wallet">Connect wallet to scan your tokens</LinkButton>
      </section>

      <section aria-labelledby="how-h" className="space-y-3 border-t border-rule pt-8">
        <h2 id="how-h" className="text-lg font-semibold">
          How a report is made
        </h2>
        <ol className="max-w-prose list-decimal space-y-2 pl-5 text-muted">
          <li>Code collects market and on-chain data and computes the risk level. The AI cannot change it.</li>
          <li>An AI agent chooses what to dig into and writes up what it found.</li>
          <li>Code checks every number the agent wrote against the data and removes any claim that does not match.</li>
        </ol>
      </section>
    </div>
  );
}
