// Manual capture of case-file reports (real CoinGecko, RPC and LLM calls; costs money). Never part of `pnpm test`.
// Run: CASES=slug:mint,... node --env-file-if-exists=.env.local node_modules/vitest/vitest.mjs run -c vitest.capture.config.mts
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const src = (p: string) => fileURLToPath(new URL(`./src/${p}`, import.meta.url));

export default defineConfig({
  resolve: { alias: { '@': src(''), 'server-only': src('test-stubs/empty.ts') } },
  test: { environment: 'node', include: ['scripts/*.capture.ts'], testTimeout: 600_000 },
});
