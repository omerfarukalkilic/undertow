import { BASE, openCrisp, startRec, stopRec, clickOn, move, mark, scrollBy, scrollToEl } from './lib.mjs';
const MINT = process.argv[2];
const s = await openCrisp({ dsf: 1 });
const { page } = s;
await page.goto(`${BASE}/markets`, { waitUntil: 'networkidle' });
await move(page, 1700, 1000, 10);
await startRec(s);
mark(page, 'go');
await page.goto(`${BASE}/token/${MINT}`, { waitUntil: 'commit' });
await page.waitForSelector('text=Key points', { timeout: 60000 });
mark(page, 'report');
await page.waitForTimeout(3500);
mark(page, 'scroll1');
// down to the chart: it builds itself on entering the view
await scrollToEl(page, page.locator('.studio-chart'), 90, 2200);
mark(page, 'chart');
await page.waitForTimeout(4200);
// click the most severe pin
const anyPin = page.locator('.pv-pin[aria-pressed="false"]').first();
mark(page, 'pin');
await clickOn(page, anyPin, { ms: 1100, pause: 500 });
await page.waitForTimeout(2500);
mark(page, 'timeline');
await scrollBy(page, 520, 2200);
await page.waitForTimeout(2000);
mark(page, 'end');
await stopRec(s, 'report');
