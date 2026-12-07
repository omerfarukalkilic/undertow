// Turns raw API recordings (tests/fixtures/raw/*.json, gitignored) into scanner-clean fixtures
// (tests/fixtures/*.json) by replacing every Solana address/signature with a deterministic placeholder.
// Same input string -> same placeholder everywhere. Numbers, timestamps, names, symbols are kept.
// Run: pnpm fixtures:sanitize
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const RAW = new URL('../tests/fixtures/raw/', import.meta.url);
const OUT = new URL('../tests/fixtures/', import.meta.url);
const B58 = /[1-9A-HJ-NP-Za-km-z]{32,88}/g;
const MAX_TRADES = 100;

const JUP_MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const WSOL = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

const map = new Map([
  [JUP_MINT, 'MINT_JUP'],
  [WSOL, 'MINT_WSOL'],
  [USDC, 'MINT_USDC'],
]);
const counters = { MINT: 0, POOL: 0, WALLET: 0, TX: 0, ADDR: 0 };
const files = readdirSync(RAW).filter((f) => f.endsWith('.json')).sort();

// The small token mint is recorded in small.info.json (data.attributes.address)
if (files.includes('small.info.json')) {
  const info = JSON.parse(readFileSync(new URL('small.info.json', RAW), 'utf8'));
  const m = info?.data?.attributes?.address;
  if (m) map.set(m, 'MINT_SMALL');
}

function place(kind, value) {
  if (!map.has(value)) {
    counters[kind]++;
    const n = counters[kind];
    map.set(value, kind === 'TX' ? `TX_${String(n).padStart(4, '0')}` : `${kind}_${String(n).padStart(3, '0')}`);
  }
  return map.get(value);
}

// Decide what kind of address a string is from the JSON path it sits under
function kindOf(path, obj) {
  const key = path[path.length - 1] ?? '';
  const p = path.join('.');
  if (/tx_hash/.test(key)) return 'TX';
  if (key === 'id' && /^(trade|liquidity_event)$/.test(obj?.type)) return 'TX';
  if (/pool_address$|^pool_address$/.test(key)) return 'POOL';
  if (/(^|_)token_address$/.test(key)) return 'MINT';
  if (key === 'id' && obj?.type === 'pool') return 'POOL';
  if (key === 'id' && obj?.type === 'token') return 'MINT';
  if (/relationships\.(base_token|quote_token)\./.test(p)) return 'MINT';
  if (/relationships\.pool\./.test(p)) return 'POOL';
  if (/^data\.attributes\.address$/.test(p) && obj?.symbol) return 'MINT'; // token info
  if (/^meta\.(token|base|quote)\.address$/.test(p)) return 'MINT';
  if (/^data\.\d+\.attributes\.address$/.test(p)) return 'POOL'; // pools lists
  if (/attributes\.balances\.\d+\.address$/.test(p)) return 'MINT'; // wallet balances
  if (/token_stats/.test(p) && /address$/.test(key)) return 'MINT';
  if (/(tx_from_address|wallet_address|developer_address|explorer_url|^address$|owner)/.test(key)) return 'WALLET';
  return 'ADDR';
}

function walk(node, path = [], parent = null) {
  if (typeof node === 'string') {
    if (/^https?:\/\//.test(node) && /image|thumb|large|small/.test(path[path.length - 1] ?? '')) return 'https://example.invalid/image.png';
    // digits-only runs (long decimals) also match the base58 alphabet: require a letter
    return node.replace(B58, (m) => (!/[A-Za-z]/.test(m) ? m : map.has(m) ? map.get(m) : place(kindOf(path, parent), m)));
  }
  if (Array.isArray(node)) return node.map((v, i) => walk(v, [...path, String(i)], parent));
  if (node && typeof node === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(node)) out[k] = k === 'next_cursor' && v ? 'CURSOR_REDACTED' : walk(v, [...path, k], node);
    return out;
  }
  return node;
}

function trim(name, body) {
  if (!/trades/.test(name) || !Array.isArray(body?.data)) return body;
  const sorted = [...body.data].sort((a, b) => Date.parse(b.attributes.block_timestamp) - Date.parse(a.attributes.block_timestamp));
  return { ...body, data: sorted.slice(0, MAX_TRADES) };
}

for (const f of files) {
  const body = trim(f, JSON.parse(readFileSync(new URL(f, RAW), 'utf8')));
  writeFileSync(new URL(f, OUT), JSON.stringify(walk(body), null, 2) + '\n');
}

console.log(`sanitized ${files.length} files; placeholders: ${JSON.stringify(counters)} (+4 fixed mints)`);
const leftover = [...map.keys()].filter((k) => map.get(k).startsWith('ADDR_'));
if (leftover.length) console.log(`WARNING: ${leftover.length} strings fell back to ADDR_nnn (unclassified)`);
