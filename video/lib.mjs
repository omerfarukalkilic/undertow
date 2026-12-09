import { chromium } from 'playwright';

export const BASE = 'https://undertowscan.vercel.app';
export const W = 1920, H = 1080;

// a visible cursor: headless Chromium draws none
const CURSOR = `
(() => {
  if (window.__cur) return;
  const c = document.createElement('div');
  c.id = '__cur';
  c.innerHTML = '<svg width="28" height="28" viewBox="0 0 28 28"><path d="M4 2 L4 22 L9.5 16.8 L13.2 25 L16.6 23.4 L12.9 15.4 L20.5 15.4 Z" fill="white" stroke="black" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  Object.assign(c.style, { position: 'fixed', left: '0', top: '0', zIndex: 2147483647, pointerEvents: 'none', transform: 'translate(-100px,-100px)', filter: 'drop-shadow(0 2px 3px rgba(0,0,0,.5))' });
  const ring = document.createElement('div');
  Object.assign(ring.style, { position: 'fixed', left: '0', top: '0', width: '44px', height: '44px', marginLeft: '-22px', marginTop: '-22px', borderRadius: '50%', border: '2px solid rgba(232,245,120,.9)', zIndex: 2147483646, pointerEvents: 'none', opacity: '0', transition: 'opacity .35s, transform .35s', transform: 'scale(.4)' });
  document.documentElement.append(c, ring);
  window.__cur = true;
  addEventListener('mousemove', (e) => { c.style.transform = 'translate(' + (e.clientX - 3) + 'px,' + (e.clientY - 2) + 'px)'; }, true);
  addEventListener('mousedown', (e) => {
    ring.style.left = e.clientX + 'px'; ring.style.top = e.clientY + 'px';
    ring.style.transition = 'none'; ring.style.opacity = '1'; ring.style.transform = 'scale(.4)';
    requestAnimationFrame(() => { ring.style.transition = 'opacity .45s, transform .45s'; ring.style.opacity = '0'; ring.style.transform = 'scale(1.3)'; });
  }, true);
})();`;

export async function open(name) {
  const browser = await chromium.launch({ args: ['--force-color-profile=srgb', '--hide-scrollbars'] });
  const ctx = await browser.newContext({
    viewport: { width: W, height: H },
    deviceScaleFactor: 1,
    colorScheme: 'dark',
    reducedMotion: 'no-preference',
    recordVideo: { dir: `raw/${name}`, size: { width: W, height: H } },
  });
  await ctx.addInitScript(CURSOR);
  const page = await ctx.newPage();
  page.__pos = { x: W / 2, y: H / 2 };
  page.__t0 = Date.now();
  page.__marks = {};
  return { browser, ctx, page };
}

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Smooth, human-paced mouse move. */
export async function move(page, x, y, ms = 900) {
  const { x: x0, y: y0 } = page.__pos;
  const steps = Math.max(12, Math.round(ms / 16));
  for (let i = 1; i <= steps; i++) {
    const t = ease(i / steps);
    await page.mouse.move(x0 + (x - x0) * t, y0 + (y - y0) * t);
    await page.waitForTimeout(ms / steps);
  }
  page.__pos = { x, y };
}

export async function center(page, locator) {
  const b = await locator.boundingBox();
  if (!b) throw new Error('no box for ' + locator);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

export async function clickOn(page, locator, { ms = 900, pause = 450 } = {}) {
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  const p = await center(page, locator);
  await move(page, p.x, p.y, ms);
  await page.waitForTimeout(pause);
  await page.mouse.down();
  await page.waitForTimeout(90);
  await page.mouse.up();
}

/** Smooth scroll by dy pixels over ms. */
export async function scrollBy(page, dy, ms = 1200) {
  await page.evaluate(({ dy, ms }) => new Promise((res) => {
    const y0 = scrollY, t0 = performance.now();
    const e = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const f = (now) => { const t = Math.min(1, (now - t0) / ms); scrollTo(0, y0 + dy * e(t)); t < 1 ? requestAnimationFrame(f) : res(); };
    requestAnimationFrame(f);
  }), { dy, ms });
}

export async function scrollToEl(page, locator, offset = 120, ms = 1200) {
  const y = await locator.evaluate((el) => el.getBoundingClientRect().top);
  await scrollBy(page, y - offset, ms);
}

/** Seconds since recording started, saved with the clip (for caption timing). */
export function mark(page, key) {
  page.__marks[key] = (Date.now() - page.__t0) / 1000;
}

export async function close({ browser, ctx, page }, name) {
  const v = page.video();
  await ctx.close();
  await browser.close();
  const p = await v.path();
  const fs = await import('node:fs');
  fs.mkdirSync('clips', { recursive: true });
  fs.copyFileSync(p, `clips/${name}.webm`);
  fs.writeFileSync(`clips/${name}.json`, JSON.stringify(page.__marks, null, 1));
  console.log(name, page.__marks);
  return p;
}

/*
 * Crisp capture: Chrome's screencast frames (JPEG q95) with their timestamps, encoded to a constant-rate H.264 clip.
 * Use instead of recordVideo (VP8 ~1 Mbps). dsf 2 gives 3840x2160 frames, sharp under zoom.
 */
export async function openCrisp({ dsf = 2 } = {}) {
  const browser = await chromium.launch({ args: ['--force-color-profile=srgb', '--hide-scrollbars', `--force-device-scale-factor=${dsf}`] });
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: dsf, colorScheme: 'dark', reducedMotion: 'no-preference' });
  await ctx.addInitScript(CURSOR);
  const page = await ctx.newPage();
  page.__pos = { x: W / 2, y: H / 2 };
  page.__marks = {};
  const cdp = await ctx.newCDPSession(page);
  const frames = [];
  cdp.on('Page.screencastFrame', async (f) => {
    frames.push({ t: f.metadata.timestamp, data: f.data });
    await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  return { browser, ctx, page, cdp, frames, dsf };
}

export async function startRec(s) {
  // without this the screencast stays at CSS-pixel size whatever deviceScaleFactor says (a navigation resets it)
  if (s.dsf > 1) await s.cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: s.dsf, mobile: false });
  await s.cdp.send('Page.startScreencast', { format: 'jpeg', quality: 95, maxWidth: W * s.dsf, maxHeight: H * s.dsf, everyNthFrame: 1 });
  s.page.__t0 = Date.now();
  s.recStart = Date.now() / 1000;
}

export async function stopRec(s, name) {
  const fs = await import('node:fs');
  const { execFileSync } = await import('node:child_process');
  await s.page.waitForTimeout(300);
  await s.cdp.send('Page.stopScreencast');
  const end = Date.now() / 1000;
  const dir = `frames/${name}`;
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const fr = s.frames.filter((f) => f.t >= s.recStart - 0.05);
  let list = '';
  fr.forEach((f, i) => {
    const file = `${String(i).padStart(5, '0')}.jpg`;
    fs.writeFileSync(`${dir}/${file}`, Buffer.from(f.data, 'base64'));
    const next = i + 1 < fr.length ? fr[i + 1].t : end;
    list += `file '${file}'\nduration ${Math.max(0.001, next - f.t).toFixed(4)}\n`;
  });
  // the first frame covers from recording start
  fs.writeFileSync(`${dir}/list.txt`, list + `file '${String(fr.length - 1).padStart(5, '0')}.jpg'\n`);
  const total = (end - (fr[0]?.t ?? s.recStart)).toFixed(3);
  fs.mkdirSync('clips', { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', `${dir}/list.txt`, '-vf', 'fps=30,format=yuv420p', '-t', total, '-c:v', 'libx264', '-preset', 'slow', '-crf', '14', `clips/${name}.mp4`]);
  const marks = Object.fromEntries(Object.entries(s.page.__marks).map(([k, v]) => [k, +(v - (fr[0] ? fr[0].t - s.recStart : 0)).toFixed(3)]));
  fs.writeFileSync(`clips/${name}.json`, JSON.stringify(marks, null, 1));
  console.log(name, fr.length, 'frames', (end - s.recStart).toFixed(1) + 's', marks);
  await s.ctx.close();
  await s.browser.close();
}
