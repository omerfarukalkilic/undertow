// Data-coverage probe: which CoinGecko endpoints does our key reach, and how much
// Solana unlock data exists? Prints results only — never the API key.
// Run: node --env-file-if-exists=.env.local scripts/probe.mjs

const KEY = process.env.COINGECKO_API_KEY;
const PLAN = (process.env.COINGECKO_API_PLAN || 'pro').toLowerCase();
if (!KEY) {
  console.error('COINGECKO_API_KEY is not set. Add it to .env.local (see .env.example).');
  process.exit(1);
}
const BASE = PLAN === 'demo' ? 'https://api.coingecko.com/api/v3' : 'https://pro-api.coingecko.com/api/v3';
const HEADER = PLAN === 'demo' ? 'x-cg-demo-api-key' : 'x-cg-pro-api-key';

const JUP_ID = 'jupiter-exchange-solana';
const JUP_MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';

async function cg(path) {
  const res = await fetch(BASE + path, { headers: { [HEADER]: KEY, accept: 'application/json' } });
  let body = null;
  try { body = await res.json(); } catch { /* non-JSON error page */ }
  return { status: res.status, body };
}

async function llama(path) {
  const res = await fetch('https://defillama-datasets.llama.fi' + path, { headers: { accept: 'application/json' } });
  return res.ok ? res.json() : null;
}

const results = [];
function report(name, status, summary) {
  results.push({ name, status, summary });
  console.log(`${status === 200 ? 'OK ' : 'NO '} [${status}] ${name} — ${summary}`);
}
const usd = (n) => (n == null ? '?' : '$' + Math.round(n).toLocaleString('en-US'));
const errMsg = (b) => JSON.stringify(b?.status?.error_message ?? b?.error ?? b ?? '').slice(0, 140);

async function main() {
  console.log(`Plan: ${PLAN} · base ${BASE} · key: set\n`);

  let r = await cg('/key');
  report('/key (plan & usage)', r.status, r.status === 200
    ? `plan=${r.body.plan} rate=${r.body.rate_limit_request_per_minute}/min monthly=${r.body.monthly_call_credit} remaining=${r.body.current_remaining_monthly_calls}`
    : errMsg(r.body));

  r = await cg('/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=250&page=1');
  const markets = r.status === 200 ? r.body : [];
  report('/coins/markets solana-ecosystem', r.status, r.status === 200
    ? `${markets.length} coins; ${markets.filter((c) => c.total_volume > 1e6).length} with 24h volume > $1M`
    : errMsg(r.body));

  r = await cg(`/coins/${JUP_ID}?localization=false&tickers=false&community_data=false&developer_data=false`);
  report('/coins/{id} JUP', r.status, r.status === 200
    ? `solana mint=${r.body.platforms?.solana ? 'yes' : 'no'} circ=${r.body.market_data?.circulating_supply} total=${r.body.market_data?.total_supply} max=${r.body.market_data?.max_supply}`
    : errMsg(r.body));

  r = await cg(`/coins/${JUP_ID}/circulating_supply_chart?days=30`);
  report('/coins/{id}/circulating_supply_chart', r.status, r.status === 200 ? `${r.body.circulating_supply?.length ?? 0} points` : errMsg(r.body));

  r = await cg(`/onchain/networks/solana/tokens/${JUP_MINT}/pools`);
  const pools = r.status === 200 ? r.body.data ?? [] : [];
  report('onchain token pools (JUP)', r.status, r.status === 200
    ? `${pools.length} pools; top liquidity ${pools.slice(0, 3).map((p) => usd(Number(p.attributes.reserve_in_usd))).join(', ')}`
    : errMsg(r.body));

  const topPool = pools[0]?.attributes?.address;
  if (topPool) {
    r = await cg(`/onchain/networks/solana/pools/${topPool}/ohlcv/hour?limit=168`);
    report('onchain pool OHLCV hourly (7d)', r.status, r.status === 200 ? `${r.body.data?.attributes?.ohlcv_list?.length ?? 0} candles` : errMsg(r.body));
    r = await cg(`/onchain/networks/solana/pools/${topPool}/trades`);
    report('onchain pool trades', r.status, r.status === 200 ? `${r.body.data?.length ?? 0} recent trades` : errMsg(r.body));
  }

  r = await cg(`/onchain/networks/solana/tokens/${JUP_MINT}/info`);
  report('onchain token info (JUP)', r.status, r.status === 200
    ? `holders=${r.body.data?.attributes?.holders?.count ?? 'n/a'} gt_score=${r.body.data?.attributes?.gt_score ?? 'n/a'}`
    : errMsg(r.body));

  r = await cg(`/onchain/networks/solana/tokens/${JUP_MINT}/top_holders`);
  report('onchain top holders (JUP)', r.status, r.status === 200 ? `${r.body.data?.attributes?.holders?.length ?? '?'} holders listed` : errMsg(r.body));

  r = await cg(`/onchain/networks/solana/tokens/${JUP_MINT}/holders_chart`);
  report('onchain holders chart (JUP)', r.status, r.status === 200 ? 'available' : errMsg(r.body));

  r = await cg('/onchain/networks/solana/trending_pools');
  report('onchain trending pools', r.status, r.status === 200 ? `${r.body.data?.length ?? 0} pools` : errMsg(r.body));

  r = await cg('/onchain/networks/solana/new_pools');
  report('onchain new pools', r.status, r.status === 200 ? `${r.body.data?.length ?? 0} pools` : errMsg(r.body));

  // DefiLlama unlock coverage for Solana-ecosystem coins
  const list = await llama('/emissionsProtocolsList');
  if (!Array.isArray(list)) {
    report('DefiLlama emissions list', 0, 'unreachable');
  } else {
    const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
    const slugs = new Set(list.map(norm));
    const matched = markets.filter((c) => slugs.has(norm(c.id)) || slugs.has(norm(c.name)) || slugs.has(norm(c.name.split(' ')[0])));
    report('DefiLlama emissions list', 200, `${list.length} protocols; name-matched to Solana-ecosystem coins: ${matched.length}`);
    const now = Date.now() / 1000;
    let upcoming = 0;
    const sample = [];
    for (const c of matched.slice(0, 25)) {
      const slug = list.find((s) => [norm(c.id), norm(c.name), norm(c.name.split(' ')[0])].includes(norm(s)));
      const d = await llama('/emissions/' + encodeURIComponent(slug));
      const events = (d?.metadata?.unlockEvents ?? []).filter((e) => e.timestamp > now && e.timestamp < now + 90 * 86400);
      if (events.length) { upcoming++; sample.push(c.symbol.toUpperCase()); }
    }
    report('DefiLlama upcoming unlocks (90d, first 25 matches)', 200, `${upcoming} tokens with events: ${sample.join(', ') || 'none'}`);
  }

  console.log(`\n${results.filter((x) => x.status === 200).length}/${results.length} checks OK`);
}

main().catch((e) => { console.error('probe failed:', e.message); process.exit(1); });
