/**
 * Genera capturas para la ficha de tienda (1280x800) con la extensión REAL:
 * feed marchitado, recibo y popup, poblando datos de ejemplo. Salida: store-assets/
 */
import https from 'node:https';
import { chromium } from 'playwright';
import selfsigned from 'selfsigned';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'store-assets');
mkdirSync(OUT, { recursive: true });
const PORT = 8445;

const FIXTURE = `<!doctype html><html><head><meta charset="utf8"><title>Shorts</title>
<style>html,body{margin:0;height:100%;overflow:hidden;font-family:system-ui}
#v{position:fixed;inset:0;background:linear-gradient(135deg,#ff0066,#7a00ff 40%,#00d4ff 75%,#ffd400);
display:flex;flex-direction:column;align-items:center;justify-content:center;color:#fff}
#v b{font-size:64px;font-weight:900;text-shadow:0 4px 16px rgba(0,0,0,.5)}
#v span{font-size:22px;opacity:.9;margin-top:10px}</style></head>
<body><div id="v"><b>VIDEO CORTO</b><span>scroll infinito · 0:14</span></div></body></html>`;

const pems = await selfsigned.generate([{ name: 'commonName', value: 'www.youtube.com' }],
  { days: 2, keySize: 2048, algorithm: 'sha256' });
const server = https.createServer({ key: pems.private, cert: pems.cert }, (_q, res) => {
  res.writeHead(200, { 'content-type': 'text/html' }); res.end(FIXTURE);
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const ctx = await chromium.launchPersistentContext('', {
  channel: 'chromium', headless: true,
  viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true,
  args: [`--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`,
    '--ignore-certificate-errors', `--host-resolver-rules=MAP www.youtube.com 127.0.0.1:${PORT}`],
});

try {
  const page = await ctx.newPage();
  await page.goto('https://www.youtube.com/shorts/DEMO', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#marchito-root', { timeout: 10000 });
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 15000 });

  // Poblar datos de ejemplo + decay rápido para la captura.
  await sw.evaluate(() => {
    const d = (n) => { const x = new Date(); x.setDate(x.getDate() - n);
      return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`; };
    const counts = {}; const vals = [[28,41,12],[19,33,8],[24,52,15],[11,20,6],[31,44,19],[17,29,9],[23,38,14]];
    for (let i=0;i<7;i++) counts[d(i)] = { youtube: vals[i][0], tiktok: vals[i][1], instagram: vals[i][2] };
    const triggers = {}; triggers[d(0)] = { boredom: 18, anxiety: 9, avoidance: 5, reflex: 14 };
    chrome.storage.local.set({
      settings: { enabled:true, decaySeconds:4, journal:true, platforms: {
        youtube:{on:true,decay:true,captions:true,block:false},
        instagram:{on:true,decay:true,captions:true,block:false},
        tiktok:{on:true,decay:true,captions:true,block:false},
        facebook:{on:true,decay:true,captions:true,block:false},
        x:{on:true,decay:false,captions:true,block:false} } },
      counts, triggers });
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#marchito-root', { timeout: 10000 });
  await page.waitForTimeout(4500);
  await page.screenshot({ path: join(OUT, '01-feed-marchitado.png') });
  console.log('✓ 01-feed-marchitado.png');

  const id = sw.url().split('/')[2];
  const rec = await ctx.newPage();
  await rec.goto(`chrome-extension://${id}/src/receipt/receipt.html`, { waitUntil: 'domcontentloaded' });
  await rec.waitForTimeout(900);
  await rec.screenshot({ path: join(OUT, '02-recibo.png') });
  console.log('✓ 02-recibo.png');

  const pop = await ctx.newPage();
  await pop.setViewportSize({ width: 400, height: 900 });
  await pop.goto(`chrome-extension://${id}/src/popup/popup.html`, { waitUntil: 'domcontentloaded' });
  await pop.waitForTimeout(700);
  await pop.screenshot({ path: join(OUT, '03-popup.png'), fullPage: true });
  console.log('✓ 03-popup.png');
} finally {
  await ctx.close(); server.close();
}
console.log('Listo: store-assets/');
