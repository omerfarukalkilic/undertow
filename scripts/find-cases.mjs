// Finds candidate "case files": Solana pools 1-6 days old whose hourly closes show a pump then a crash
// (the same shape events.ts calls pump_dump). Read-only CoinGecko calls; prints results only, never the key.
// Run: node --env-file-if-exists=.env.local scripts/find-cases.mjs [pages=4]

const KEY = process.env.COINGECKO_API_KEY;
if (!KEY) {
  console.error('COINGECKO_API_KEY is not set.');
  process.exit(1);
}
const BASE = 'https://pro-api.coingecko.com/api/v3';
const PAGES = Number(process.argv[2] ?? 4);
let calls = 0;

async function cg(path) {
  calls++;
  const res = await fetch(BASE + path, { headers: { 'x-cg-pro-api-key': KEY, accept: 'application/json' } });
  if (!res.ok) return null;
  return res.json();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const usd = (n) => '$' + Math.round(n).toLocaleString('en-US');

async function main() {
  const pools = new Map();
  for (const sort of ['h24_volume_usd_desc', 'h24_tx_count_desc']) {
    for (let page = 1; page <= PAGES; page++) {
      const q = `/onchain/pools/megafilter?networks=solana&pool_created_hour_min=24&pool_created_hour_max=144&reserve_in_usd_min=2000&include=base_token&sort=${sort}&page=${page}`;
      const r = await cg(q);
      const names = new Map((r?.included ?? []).map((t) => [t.id, t.attributes]));
      for (const p of r?.data ?? []) {
        const base = names.get(p.relationships?.base_token?.data?.id);
        if (!base) continue;
        pools.set(p.attributes.address, {
          pool: p.attributes.address,
          name: p.attributes.name,
          symbol: base.symbol,
          mint: base.address,
          createdAt: p.attributes.pool_created_at,
          reserve: Number(p.attributes.reserve_in_usd ?? 0),
          vol24: Number(p.attributes.volume_usd?.h24 ?? 0),
        });
      }
    }
  }
  console.log(`${pools.size} pools to check`);

  const out = [];
  for (const p of pools.values()) {
    const r = await cg(`/onchain/networks/solana/pools/${p.pool}/ohlcv/hour?limit=168&token=${p.mint}`);
    const list = (r?.data?.attributes?.ohlcv_list ?? []).map((c) => ({ t: c[0] * 1000, close: c[4], vol: c[5] })).sort((a, b) => a.t - b.t);
    if (list.length < 6) continue;
    // biggest rise from a low to a later peak, then the deepest fall after that peak
    let best = null;
    let low = list[0];
    for (let i = 1; i < list.length; i++) {
      if (list[i].close < low.close) low = list[i];
      const gain = list[i].close / low.close - 1;
      if (!best || gain > best.gain) best = { gain, low, peak: list[i], i };
    }
    if (!best || best.gain < 1) continue;
    const after = list.slice(best.i);
    const trough = after.reduce((m, c) => (c.close < m.close ? c : m), after[0]);
    const fall = 1 - trough.close / best.peak.close;
    if (fall < 0.7) continue;
    const totalVol = list.reduce((s, c) => s + c.vol, 0);
    out.push({ ...p, gainPct: Math.round(best.gain * 100), fallPct: Math.round(fall * 100), peakAt: new Date(best.peak.t).toISOString(), hoursToCrash: Math.round((trough.t - best.peak.t) / 3.6e6), vol7d: totalVol });
    await sleep(120);
  }
  out.sort((a, b) => b.vol7d - a.vol7d);
  for (const c of out.slice(0, 15)) {
    console.log(
      `${c.symbol.padEnd(10)} ${c.mint}  +${c.gainPct}% then -${c.fallPct}% (peak ${c.peakAt.slice(5, 16)}Z, trough +${c.hoursToCrash}h)  vol7d ${usd(c.vol7d)}  reserve now ${usd(c.reserve)}  created ${c.createdAt.slice(5, 16)}`,
    );
  }
  console.log(`\n${out.length} candidates, ${calls} API calls`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : 'failed');
  process.exit(1);
});
