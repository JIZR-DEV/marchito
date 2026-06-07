/**
 * Verificación E2E del CONTEO POR VIEWPORT (bug #2) en navegador REAL.
 *
 * El motor cuenta los feeds tipo For You / Reels con un IntersectionObserver
 * sobre los <video>. Aquí lo probamos contra el IntersectionObserver REAL de
 * Chromium (no el mock de jsdom): servimos un señuelo HTTPS con 5 <video> a
 * pantalla completa, mapeamos www.tiktok.com → local, y scrolleamos de verdad,
 * comprobando que cuenta una vez por video y NO recuenta los ya vistos.
 */
import https from 'node:https';
import { chromium } from 'playwright';
import selfsigned from 'selfsigned';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8444;

// Feed señuelo: 5 "videos" a pantalla completa, apilados y scrolleables.
const FIXTURE = `<!doctype html><html><head><meta charset="utf8"><title>For You</title>
<style>html,body{margin:0;padding:0}
.v{display:block;width:100vw;height:100vh;border:0}
.v:nth-child(1){background:linear-gradient(135deg,#ff0066,#00d4ff)}
.v:nth-child(2){background:linear-gradient(135deg,#00d4ff,#ffd400)}
.v:nth-child(3){background:linear-gradient(135deg,#ffd400,#ff0066)}
.v:nth-child(4){background:linear-gradient(135deg,#7a00ff,#00ffa3)}
.v:nth-child(5){background:linear-gradient(135deg,#00ffa3,#ff0066)}
</style></head><body>
<video class="v" muted src="https://cdn.example/clip1.mp4"></video>
<video class="v" muted src="https://cdn.example/clip2.mp4"></video>
<video class="v" muted src="https://cdn.example/clip3.mp4"></video>
<video class="v" muted src="https://cdn.example/clip4.mp4"></video>
<video class="v" muted src="https://cdn.example/clip5.mp4"></video>
</body></html>`;

const pems = await selfsigned.generate(
  [{ name: 'commonName', value: 'www.tiktok.com' }],
  { days: 2, keySize: 2048, algorithm: 'sha256' },
);
const server = https.createServer({ key: pems.private, cert: pems.cert }, (_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(FIXTURE);
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

let pass = 0, fail = 0;
const ok = (n, c) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n); } };

const ctx = await chromium.launchPersistentContext('', {
  headless: false,
  viewport: { width: 420, height: 760 },
  ignoreHTTPSErrors: true,
  args: [
    '--headless=new',
    `--disable-extensions-except=${ROOT}`,
    `--load-extension=${ROOT}`,
    '--ignore-certificate-errors',
    `--host-resolver-rules=MAP www.tiktok.com 127.0.0.1:${PORT}`,
  ],
});

const tiktokCount = async (sw) => {
  const c = await sw.evaluate(() => chrome.storage.local.get('counts'));
  const day = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
  return c.counts?.[day]?.tiktok || 0;
};
const scrollTo = async (page, idx) => {
  await page.evaluate((i) => document.querySelectorAll('.v')[i].scrollIntoView({ behavior: 'instant', block: 'start' }), idx);
  await page.waitForTimeout(3000); // IO dispara + umbral de atención (2s) + persistencia
};

try {
  const page = await ctx.newPage();
  await page.goto('https://www.tiktok.com/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#marchito-root', { timeout: 10000 });
  ok('content script activo en tiktok.com (modo viewport)', true);

  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 15000 });

  // El primer video ya está en pantalla al cargar → debe contarse tras 2s.
  await page.waitForTimeout(2400); // engancha <video> + IO + umbral de atención (2s)
  const c1 = await tiktokCount(sw);
  ok(`cuenta el 1er video al entrar (=${c1})`, c1 === 1);

  // Scroll a los videos 2 y 3 → cada src nuevo suma 1.
  await scrollTo(page, 1);
  const c2 = await tiktokCount(sw);
  ok(`scroll al 2º video cuenta (=${c2})`, c2 === 2);

  await scrollTo(page, 2);
  const c3 = await tiktokCount(sw);
  ok(`scroll al 3er video cuenta (=${c3})`, c3 === 3);

  // Permanecer en el mismo video (re-disparar el IO sin cambiar de src) NO recuenta.
  await scrollTo(page, 2);
  const c4 = await tiktokCount(sw);
  ok(`permanecer en el mismo video NO recuenta (=${c4})`, c4 === 3);

  // Seguir avanzando: 4º y 5º suman.
  await scrollTo(page, 3);
  const c5 = await tiktokCount(sw);
  ok(`scroll al 4º video cuenta (=${c5})`, c5 === 4);

  await scrollTo(page, 4);
  const c6 = await tiktokCount(sw);
  ok(`scroll al 5º video cuenta (=${c6})`, c6 === 5);

  // El pill del overlay refleja el conteo.
  const pill = await page.$eval('#marchito-root', (el) => el.children[3].textContent);
  ok(`pill muestra el conteo ("${pill}")`, /5 hoy/.test(pill));

} finally {
  await ctx.close();
  server.close();
}

console.log(`\n──────────────\nVIEWPORT (navegador real): ${pass} OK, ${fail} fallos`);
process.exit(fail ? 1 : 0);
