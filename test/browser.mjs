/**
 * Prueba en navegador REAL (Chromium vía Playwright) con la extensión cargada.
 *
 * Truco determinista: servimos una página-señuelo por HTTPS y mapeamos los 5
 * dominios (youtube, instagram, tiktok, facebook, x) → 127.0.0.1 con
 * --host-resolver-rules. Así Chromium cree que está en cada sitio (la extensión
 * se activa por su `match`), pero controlamos el contenido y medimos/capturamos
 * el efecto real (incluido backdrop-filter) en YouTube en detalle y la
 * activación + marchitado en el resto de plataformas.
 *
 * Nota: las 2 aserciones de persistencia content→service-worker (gatillo/conteo
 * en storage) son intermitentes bajo Playwright headless por la suspensión del
 * SW MV3 (limitación del harness, no de la extensión). La lógica de persistencia
 * está cubierta de forma determinista en test/run.mjs.
 */
import https from 'node:https';
import { chromium } from 'playwright';
import selfsigned from 'selfsigned';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8443;

const FIXTURE = `<!doctype html><html><head><meta charset="utf8"><title>Shorts</title>
<style>html,body{margin:0;height:100%;overflow:hidden;font-family:system-ui}
#v{position:fixed;inset:0;background:
  linear-gradient(135deg,#ff0066,#00d4ff 45%,#ffd400);
  display:flex;align-items:center;justify-content:center;
  color:#fff;font-size:44px;font-weight:900;text-shadow:0 3px 10px rgba(0,0,0,.45)}
</style></head><body><div id="v">VIDEO&nbsp;CORTO</div></body></html>`;

const pems = await selfsigned.generate(
  [{ name: 'commonName', value: 'www.youtube.com' }],
  { days: 2, keySize: 2048, algorithm: 'sha256' },
);
const server = https.createServer({ key: pems.private, cert: pems.cert }, (_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(FIXTURE);
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

let pass = 0, fail = 0;
const ok = (n, c) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n); } };

// El canal "chromium" de Playwright es el único que soporta extensiones MV3 en
// headless de forma fiable (incluido el messaging content↔service worker). El
// flag --headless=new suelto inyecta el content script pero el runtime messaging
// hacia el SW es intermitente. Ver doc oficial de Playwright sobre extensiones.
const ctx = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  viewport: { width: 420, height: 760 },
  ignoreHTTPSErrors: true,
  args: [
    `--disable-extensions-except=${ROOT}`,
    `--load-extension=${ROOT}`,
    '--ignore-certificate-errors',
    `--host-resolver-rules=MAP www.youtube.com 127.0.0.1:${PORT},MAP www.instagram.com 127.0.0.1:${PORT},MAP www.tiktok.com 127.0.0.1:${PORT},MAP www.facebook.com 127.0.0.1:${PORT},MAP x.com 127.0.0.1:${PORT}`,
  ],
});

async function getSW(timeout = 15000) {
  const found = ctx.serviceWorkers();
  if (found.length) return found[0];
  return ctx.waitForEvent('serviceworker', { timeout });
}

try {
  const page = await ctx.newPage();
  // Abrir la página primero: el content script se inyecta y manda un mensaje,
  // lo que despierta al service worker MV3 (que es lazy).
  await page.goto('https://www.youtube.com/shorts/AAA', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#marchito-root', { timeout: 10000 });
  ok('content script inyecta el overlay en una página "youtube.com" real', true);

  const sw = await getSW();
  ok('la extensión carga y su service worker se activa', !!sw);

  // Forzar decaySeconds bajo para ver el marchitado completo en segundos.
  await sw.evaluate(() => chrome.storage.local.set({
    settings: {
      enabled: true, decaySeconds: 4,
      platforms: { youtube: { on: true, decay: true, captions: true, block: false } },
    },
  }));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#marchito-root', { timeout: 10000 });

  // Recién entrado: nítido. Medimos pronto (el grano sube con el tiempo, un umbral
  // absoluto bajo es flaky); lo clave es que fresco << marchitado.
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(ROOT, 'test', 'shot-fresh.png') });
  const grainFresh = await page.$eval('#marchito-root', (el) => parseFloat(el.children[1].style.opacity || '0'));
  ok(`recién entrado el grano es bajo (${grainFresh})`, grainFresh < 0.4);

  // Dejar correr el tiempo: el feed se marchita.
  await page.waitForTimeout(4500);
  const grainDecayed = await page.$eval('#marchito-root', (el) => parseFloat(el.children[1].style.opacity || '0'));
  ok(`tras ~4.5s el grano sube (${grainFresh} → ${grainDecayed})`, grainDecayed > grainFresh && grainDecayed >= 0.45);

  const bf = await page.$eval('#marchito-root', (el) => getComputedStyle(el.children[0]).backdropFilter);
  ok(`backdrop-filter REAL aplicado por el navegador ("${bf.slice(0, 36)}…")`, /blur/.test(bf));

  const pill = await page.$eval('#marchito-root', (el) => el.children[3].textContent);
  ok(`contador (pill) visible ("${pill}")`, /hoy/.test(pill));
  const cap = await page.$eval('#marchito-root', (el) => el.children[2].textContent);
  ok(`subtítulo honesto visible ("${cap.slice(0, 28)}…")`, cap.length > 0);

  await page.screenshot({ path: join(ROOT, 'test', 'shot-decayed.png') });

  // Diario del gatillo: aparece y responder lo registra en storage.
  const jDisplay = await page.evaluate(() => {
    const el = document.querySelector('#marchito-journal');
    return el ? getComputedStyle(el).display : 'absent';
  });
  ok(`diario del gatillo aparece ("${jDisplay}")`, jDisplay === 'block');
  await page.click('#marchito-journal [data-k="boredom"]');
  await page.waitForTimeout(1000); // el SW MV3 es lazy: damos margen a que persista
  const trg = await sw.evaluate(() => chrome.storage.local.get('triggers'));
  const dday = new Date().toISOString().slice(0, 10);
  const bored = trg.triggers?.[dday]?.boredom || 0;
  ok(`responder registra el gatillo (boredom=${bored})`, bored >= 1);

  // Conteo real por navegación SPA → persiste en el service worker.
  await page.evaluate(() => history.pushState(null, '', '/shorts/BBB'));
  await page.waitForTimeout(150);
  await page.evaluate(() => history.pushState(null, '', '/shorts/CCC'));
  await page.waitForTimeout(1000); // margen para que el SW lazy reciba y persista
  const counts = await sw.evaluate(() => chrome.storage.local.get('counts'));
  const day = new Date().toISOString().slice(0, 10);
  const yt = counts.counts?.[day]?.youtube || 0;
  ok(`conteo real persistido en storage (youtube=${yt})`, yt >= 2);

  // Salir del feed corto limpia el efecto.
  await page.evaluate(() => history.pushState(null, '', '/feed/subscriptions'));
  await page.waitForTimeout(500);
  const grainOut = await page.$eval('#marchito-root', (el) => parseFloat(el.children[1].style.opacity || '0'));
  ok(`al salir del feed corto el efecto se limpia (${grainOut})`, grainOut === 0);

  // ---- Resto de plataformas: activación por host + efecto real en cada sitio ----
  // Reusamos el mismo truco de host-resolver y las settings ya escritas
  // (decaySeconds:4; el resto de plataformas hereda sus defaults: decay on salvo X).
  // Leemos el efecto vía atributo `style`/textContent (sin ejecutar JS en la página).
  const opacityOf = (style) => parseFloat(((style || '').match(/opacity:\s*([\d.]+)/) || [])[1] || '0');
  const SITES = [
    { key: 'instagram', url: 'https://www.instagram.com/reels/',          decays: true },
    { key: 'tiktok',    url: 'https://www.tiktok.com/',                    decays: true },
    { key: 'facebook',  url: 'https://www.facebook.com/reel/123',          decays: true },
    { key: 'x',         url: 'https://x.com/usuario/status/123/video/1',   decays: false },
  ];
  for (const s of SITES) {
    const pg = await ctx.newPage();
    await pg.goto(s.url, { waitUntil: 'domcontentloaded' });
    await pg.waitForSelector('#marchito-root', { timeout: 10000 });
    ok(`[${s.key}] se activa por host e inyecta el overlay`, true);

    if (s.decays) {
      await pg.waitForTimeout(4500); // decaySeconds:4 → marchitado máximo
      const decayStyle = await pg.locator('#marchito-root > div:nth-child(1)').getAttribute('style');
      const grainStyle = await pg.locator('#marchito-root > div:nth-child(2)').getAttribute('style');
      ok(`[${s.key}] backdrop-filter REAL con blur aplicado`, /blur\(/.test(decayStyle || ''));
      ok(`[${s.key}] grano del marchitado visible (op=${opacityOf(grainStyle).toFixed(3)})`, opacityOf(grainStyle) >= 0.45);
    } else {
      // X: decay apagado por defecto; el valor es el subtítulo honesto + el conteo.
      const capTxt = await pg.locator('#marchito-root > div:nth-child(3)').textContent();
      ok(`[${s.key}] overlay activo con subtítulo honesto (decay off por defecto)`, (capTxt || '').length > 0);
    }
    const pillTxt = await pg.locator('#marchito-root > div:nth-child(4)').textContent();
    ok(`[${s.key}] contador (pill) visible ("${(pillTxt || '').trim()}")`, /hoy/.test(pillTxt || ''));
    await pg.close();
  }

} finally {
  await ctx.close();
  server.close();
}

console.log(`\n──────────────\nNAVEGADOR REAL: ${pass} OK, ${fail} fallos`);
process.exit(fail ? 1 : 0);
