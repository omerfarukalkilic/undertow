// Depth probe: how much history do CoinGecko onchain endpoints return for Solana tokens?
// Saves public API bodies to tests/fixtures/ (never headers, never the key).
// Run: pnpm probe:depth  (node --env-file-if-exists=.env.local scripts/probe-depth.mjs)
import { mkdirSync, writeFileSync } from 'node:fs';

const KEY = process.env.COINGECKO_API_KEY;
const PLAN = (process.env.COINGECKO_API_PLAN || 'pro').toLowerCase();
if (!KEY) {
  console.error('COINGECKO_API_KEY is not set. Add it to .env.local (see .env.example).');
  process.exit(1);
}
const BASE = PLAN === 'demo' ? 'https://api.coingecko.com/api/v3' : 'https://pro-api.coingecko.com/api/v3';
const HEADER = PLAN === 'demo' ? 'x-cg-demo-api-key' : 'x-cg-pro-api-key';

const JUP_MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const NET = '/onchain/networks/solana';
const FIX = new URL('../tests/fixtures/', import.meta.url);
mkdirSync(FIX, { recursive: true });

let calls = 0;
async function cg(path) {
  calls++;
  const res = await fetch(BASE + path, { headers: { [HEADER]: KEY, accept: 'application/json' } });
  let body = null;
  try { body = await res.json(); } catch { /* non-JSON error page */ }
  return { status: res.status, body };
}
const save = (name, body) => writeFileSync(new URL(name, FIX), JSON.stringify(body, null, 2) + '\n');
const errMsg = (b) => JSON.stringify(b?.status?.error_message ?? b?.error ?? b ?? '').slice(0, 160);
const say = (name, status, summary) => console.log(`${status === 200 ? 'OK ' : 'NO '} [${status}] ${name} — ${summary}`);
const iso = (s) => new Date(s * 1000).toISOString();
const days = (a, b) => ((b - a) / 86400).toFixed(2);
const keys = (o) => (o && typeof o === 'object' ? Object.keys(o).join(',') : String(o));
const tsOf = (a) => a.map((t) => Date.parse(t.attributes.block_timestamp) / 1000);

// Run the same measurement set for one token; returns pool address + a public holder address
async function probeToken(tag, mint, poolHint) {
  console.log(`\n=== ${tag} (${mint}) ===`);
  let r = await cg(`${NET}/tokens/${mint}/pools`);
  say(`${tag} token pools`, r.status, r.status === 200 ? `${r.body.data?.length ?? 0} pools; attr keys: ${keys(r.body.data?.[0]?.attributes)}` : errMsg(r.body));
  if (r.status === 200) save(`${tag}.pools.json`, r.body);
  const pool = poolHint ?? r.body?.data?.[0]?.attributes?.address;
  if (!pool) return null;
  console.log(`${tag} pool=${pool} reserve_in_usd=${r.body?.data?.[0]?.attributes?.reserve_in_usd}`);

  r = await cg(`${NET}/tokens/${mint}/info`);
  const ia = r.body?.data?.attributes;
  say(`${tag} token info`, r.status, r.status === 200
    ? `attr keys: ${keys(ia)}; mint_authority=${JSON.stringify(ia?.mint_authority)} freeze_authority=${JSON.stringify(ia?.freeze_authority)} is_honeypot=${JSON.stringify(ia?.is_honeypot)} holders.count=${ia?.holders?.count} gt_score=${ia?.gt_score}; holders keys: ${keys(ia?.holders)}; gt_score_details: ${keys(ia?.gt_score_details)}`
    : errMsg(r.body));
  if (r.status === 200) save(`${tag}.info.json`, r.body);

  r = await cg(`${NET}/tokens/${mint}/top_holders?holders=40`);
  const hl = r.body?.data?.attributes?.holders;
  say(`${tag} top_holders`, r.status, r.status === 200 ? `${hl?.length} holders; item keys: ${keys(hl?.[0])}; attr keys: ${keys(r.body.data?.attributes)}` : errMsg(r.body));
  if (r.status === 200) save(`${tag}.top_holders.json`, r.body);
  const holderAddr = hl?.[0]?.address ?? hl?.[0]?.wallet_address ?? null;

  for (const d of ['7', '30', 'max']) {
    r = await cg(`${NET}/tokens/${mint}/holders_chart?days=${d}`);
    const list = r.body?.data?.attributes?.token_holders_list ?? [];
    const ts = list.map((x) => {
      const n = Number(x[0]);
      if (Number.isFinite(n)) return n > 1e12 ? n / 1000 : n;
      return Date.parse(x[0]) / 1000; // ISO string timestamp
    });
    say(`${tag} holders_chart days=${d}`, r.status, r.status === 200
      ? `${list.length} points; first=${ts.length ? iso(Math.min(...ts)) : '-'} last=${ts.length ? iso(Math.max(...ts)) : '-'} span=${ts.length ? days(Math.min(...ts), Math.max(...ts)) : 0}d; sample=${JSON.stringify(list[0])}; meta keys: ${keys(r.body.meta)}`
      : errMsg(r.body));
    if (r.status === 200) save(d === 'max' ? `${tag}.holders_chart.json` : `${tag}.holders_chart.d${d}.json`, r.body);
  }

  r = await cg(`${NET}/pools/${pool}/trades`);
  let tr = r.body?.data ?? [];
  let t = tsOf(tr);
  say(`${tag} trades (default 1d)`, r.status, r.status === 200
    ? `${tr.length} trades; oldest=${t.length ? iso(Math.min(...t)) : '-'} newest=${t.length ? iso(Math.max(...t)) : '-'} span=${t.length ? ((Math.max(...t) - Math.min(...t)) / 3600).toFixed(1) : 0}h; next_cursor=${r.body.meta?.next_cursor ? 'yes' : 'no'}; attr keys: ${keys(tr[0]?.attributes)}`
    : errMsg(r.body));
  if (r.status === 200) save(`${tag}.trades.json`, r.body);

  r = await cg(`${NET}/pools/${pool}/trades?trading_period=7d&per_page=300`);
  tr = r.body?.data ?? [];
  t = tsOf(tr);
  say(`${tag} trades trading_period=7d (page 1)`, r.status, r.status === 200
    ? `${tr.length} trades; oldest=${t.length ? iso(Math.min(...t)) : '-'} newest=${t.length ? iso(Math.max(...t)) : '-'} span=${t.length ? days(Math.min(...t), Math.max(...t)) : 0}d; next_cursor=${r.body.meta?.next_cursor ? 'yes' : 'no'}`
    : errMsg(r.body));
  if (r.status === 200) save(`${tag}.trades.7d.json`, r.body);

  for (const tf of ['hour', 'day']) {
    r = await cg(`${NET}/pools/${pool}/ohlcv/${tf}?limit=1000`);
    const list = r.body?.data?.attributes?.ohlcv_list ?? [];
    const ot = list.map((c) => c[0]);
    say(`${tag} ohlcv ${tf} limit=1000`, r.status, r.status === 200
      ? `${list.length} candles; first=${ot.length ? iso(Math.min(...ot)) : '-'} last=${ot.length ? iso(Math.max(...ot)) : '-'} span=${ot.length ? days(Math.min(...ot), Math.max(...ot)) : 0}d; sample=${JSON.stringify(list[0])}`
      : errMsg(r.body));
    if (r.status === 200) save(`${tag}.ohlcv_${tf}.json`, r.body);
  }

  r = await cg(`${NET}/pools/${pool}/liquidity_events?per_page=50`);
  const ev = r.body?.data ?? [];
  const et = tsOf(ev);
  say(`${tag} liquidity_events`, r.status, r.status === 200
    ? `${ev.length} events; oldest=${et.length ? iso(Math.min(...et)) : '-'} newest=${et.length ? iso(Math.max(...et)) : '-'}; attr keys: ${keys(ev[0]?.attributes)}`
    : errMsg(r.body));
  if (r.status === 200) save(`${tag}.liquidity_events.json`, r.body);

  return { pool, holderAddr };
}

// Extra endpoints (run: pnpm probe:depth -- --extras): token-level trades, wallet trades/pnl, top traders.
// Uses a public top-holder address of JUP, never a user's wallet.
async function extras() {
  let r = await cg(`${NET}/tokens/${JUP_MINT}/top_holders?holders=1`);
  const wallet = r.body?.data?.attributes?.holders?.[0]?.address;
  if (!wallet) return console.log('NO  no public wallet address available');

  r = await cg(`${NET}/tokens/${JUP_MINT}/trades`);
  let tr = r.body?.data ?? [];
  let t = tsOf(tr);
  say('jup token trades (default)', r.status, r.status === 200
    ? `${tr.length} trades; oldest=${iso(Math.min(...t))} newest=${iso(Math.max(...t))} span=${((Math.max(...t) - Math.min(...t)) / 3600).toFixed(1)}h; next_cursor=${r.body.meta?.next_cursor ? 'yes' : 'no'}; attr keys: ${keys(tr[0]?.attributes)}`
    : errMsg(r.body));
  if (r.status === 200) save('jup.token_trades.json', r.body);

  r = await cg(`${NET}/wallets/${wallet}/trades`);
  tr = r.body?.data ?? [];
  t = tsOf(tr);
  say('wallet trades', r.status, r.status === 200
    ? `${tr.length} trades; oldest=${t.length ? iso(Math.min(...t)) : '-'} newest=${t.length ? iso(Math.max(...t)) : '-'}; next_cursor=${r.body.meta?.next_cursor ? 'yes' : 'no'}; attr keys: ${keys(tr[0]?.attributes)}`
    : errMsg(r.body));
  if (r.status === 200) save('wallet.trades.json', r.body);

  r = await cg(`/onchain/wallets/${wallet}/pnl?networks=solana`);
  say('wallet pnl', r.status, r.status === 200 ? `data keys: ${keys(r.body.data)}; attr keys: ${keys(r.body.data?.attributes)}` : errMsg(r.body));
  if (r.status === 200) save('wallet.pnl.json', r.body);

  r = await cg(`${NET}/tokens/${JUP_MINT}/top_traders`);
  const tt = r.body?.data?.attributes?.traders;
  say('top_traders', r.status, r.status === 200 ? `attr keys: ${keys(r.body.data?.attributes)}; ${tt?.length} traders; item keys: ${keys(tt?.[0])}` : errMsg(r.body));
  if (r.status === 200) save('jup.top_traders.json', r.body);

  console.log(`\nAPI calls made: ${calls}`);
}

async function main() {
  console.log(`Plan: ${PLAN} · base ${BASE} · key: set`);

  let r = await cg('/key');
  say('/key', r.status, r.status === 200 ? `plan=${r.body.plan}` : errMsg(r.body));

  if (process.argv.includes('--extras')) return extras();

  const jup = await probeToken('jup', JUP_MINT);

  // Pick a "small" token: reserve < $50k and some trades; prefer a pool older than 3 days
  // (new_pools alone is minutes old and says nothing about depth), so also scan trending_pools.
  let smallMint = null;
  let smallPool = null;
  const candidates = [];
  for (const ep of ['new_pools', 'trending_pools']) {
    r = await cg(`${NET}/${ep}?include=base_token`);
    say(ep, r.status, r.status === 200 ? `${r.body.data?.length ?? 0} pools` : errMsg(r.body));
    for (const p of r.body?.data ?? []) {
      const a = p.attributes;
      const trades = (a.transactions?.h24?.buys ?? 0) + (a.transactions?.h24?.sells ?? 0);
      const res = Number(a.reserve_in_usd);
      const ageD = (Date.now() - Date.parse(a.pool_created_at)) / 86400000;
      if (res > 1000 && res < 50000 && trades >= 10) candidates.push({ ep, p, a, res, trades, ageD });
    }
  }
  candidates.sort((x, y) => y.ageD - x.ageD);
  const pick = candidates.find((c) => c.ageD >= 3) ?? candidates[0];
  if (pick) {
    smallMint = String(pick.p.relationships?.base_token?.data?.id ?? '').replace(/^solana_/, '');
    smallPool = pick.a.address;
    console.log(`small pick (${pick.ep}): ${pick.a.name} mint=${smallMint} pool=${smallPool} reserve=$${Math.round(pick.res)} h24 tx=${pick.trades} age=${pick.ageD.toFixed(1)}d`);
  }
  let small = null;
  if (smallMint) small = await probeToken('small', smallMint, smallPool);
  else console.log('NO  no suitable small token found in new_pools/trending_pools');

  // Trades pagination: how many pages of 300 to cover a full 24h on a busy pool?
  if (jup?.pool) {
    let cursor = '';
    let all = [];
    for (let page = 1; page <= 12; page++) {
      r = await cg(`${NET}/pools/${jup.pool}/trades?trading_period=1d&per_page=300${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      if (r.status !== 200) { say(`jup trades page ${page}`, r.status, errMsg(r.body)); break; }
      all = all.concat(r.body.data ?? []);
      const t = tsOf(all);
      cursor = r.body.meta?.next_cursor ?? '';
      if (!cursor || (Math.max(...t) - Math.min(...t)) >= 86400) break;
    }
    const t = tsOf(all);
    say('jup trades pagination (1d, per_page=300)', 200, `${all.length} trades after paging; oldest=${t.length ? iso(Math.min(...t)) : '-'} newest=${t.length ? iso(Math.max(...t)) : '-'} span=${t.length ? ((Math.max(...t) - Math.min(...t)) / 3600).toFixed(1) : 0}h; more=${cursor ? 'yes' : 'no'}`);
  }

  // Liquidity events only exist for PumpSwap / Meteora DAMM v2 pools: find one
  r = await cg(`${NET}/dexes/pumpswap/pools`);
  const ps = r.body?.data ?? [];
  say('pumpswap top pools', r.status, r.status === 200 ? `${ps.length} pools` : errMsg(r.body));
  const psPool = ps.find((p) => Number(p.attributes.reserve_in_usd) < 200000) ?? ps[0];
  if (psPool) {
    const addr = psPool.attributes.address;
    r = await cg(`${NET}/pools/${addr}/liquidity_events?per_page=50`);
    const ev = r.body?.data ?? [];
    const et = tsOf(ev);
    say('pumpswap pool liquidity_events', r.status, r.status === 200
      ? `pool=${addr} ${ev.length} events; oldest=${et.length ? iso(Math.min(...et)) : '-'} newest=${et.length ? iso(Math.max(...et)) : '-'}; next_cursor=${r.body.meta?.next_cursor ? 'yes' : 'no'}; attr keys: ${keys(ev[0]?.attributes)}; kinds=${[...new Set(ev.map((e) => e.attributes.kind))].join(',')}`
      : errMsg(r.body));
    if (r.status === 200) save('pumpswap.liquidity_events.json', r.body);
  }

  // Wallet balances (Solana) — public top-holder address of JUP
  if (jup?.holderAddr) {
    r = await cg(`/onchain/wallets/${jup.holderAddr}/balances?networks=solana`);
    say('wallet balances (solana)', r.status, r.status === 200 ? `data keys: ${keys(r.body.data)}; attr keys: ${keys(r.body.data?.attributes ?? r.body.data?.[0])}` : errMsg(r.body));
    if (r.status === 200) save('wallet.balances.json', r.body);
  } else {
    console.log('NO  wallet balances — no holder address found');
  }

  r = await cg('/search?query=bonk');
  say('/search?query=bonk', r.status, r.status === 200 ? `keys: ${keys(r.body)}; coins=${r.body.coins?.length}` : errMsg(r.body));
  if (r.status === 200) save('search.coins.json', r.body);

  r = await cg('/onchain/search/pools?query=bonk&network=solana');
  say('onchain search pools bonk', r.status, r.status === 200 ? `${r.body.data?.length ?? 0} pools; first=${r.body.data?.[0]?.attributes?.name}` : errMsg(r.body));
  if (r.status === 200) save('search.pools.json', r.body);

  console.log(`\nAPI calls made: ${calls}; small token probed: ${small ? 'yes' : 'no'}`);
}

main().catch((e) => { console.error('probe failed:', e.message); process.exit(1); });
