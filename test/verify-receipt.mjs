/**
 * Verificación end-to-end del recibo (Brain Rot Receipt) en navegador REAL.
 * Comprueba el fix del bug crítico (`api` indefinido) y que el recibo se rellena,
 * incluso tras quitar web_accessible_resources del manifest.
 */
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (n, c) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n); } };

const ctx = await chromium.launchPersistentContext('', {
  headless: false,
  args: ['--headless=new', `--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`],
});

try {
  // Despertar el service worker para sembrar datos.
  const page = await ctx.newPage();
  await page.goto('about:blank');
  let sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 15000 });
  ok('service worker activo', !!sw);

  const extId = sw.url().split('/')[2];

  // Sembrar 7 días de consumo + gatillos.
  await sw.evaluate(() => chrome.storage.local.set({
    counts: { '2026-06-06': { youtube: 12, tiktok: 8 }, '2026-06-05': { instagram: 5 } },
    triggers: { '2026-06-06': { boredom: 4, anxiety: 1 } },
  }));

  // Abrir el recibo como página de extensión (sin web_accessible_resources).
  const receiptUrl = `chrome-extension://${extId}/src/receipt/receipt.html`;
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(receiptUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);

  ok('receipt.html abre sin web_accessible_resources', page.url() === receiptUrl);
  ok('no lanza ReferenceError (api definido)', !errors.some((e) => /is not defined/.test(e)));

  const total = await page.$eval('#totalCount', (el) => el.textContent.trim());
  ok(`total de videos se rellena (=${total}, esperado 25)`, total === '25');

  const cost = await page.$eval('#cost', (el) => el.textContent.trim());
  ok(`coste calculado ("${cost}")`, /\$/.test(cost) && !/—/.test(cost));

  const rows = await page.$eval('#rows', (el) => el.children.length);
  ok(`desglose por plataforma renderizado (${rows} filas)`, rows >= 3);

  const trg = await page.$eval('#triggers', (el) => el.textContent);
  ok(`gatillos renderizados ("${trg.replace(/\s+/g, ' ').trim().slice(0, 30)}…")`, /Aburrimiento/.test(trg));

  // El botón Copiar tiene su listener (el fallo del bug abortaba main antes).
  const copyWorks = await page.evaluate(async () => {
    const b = document.getElementById('copy');
    b.click();
    await new Promise((r) => setTimeout(r, 100));
    return /Copiado/.test(b.textContent);
  });
  ok('botón Copiar responde (listener registrado)', copyWorks);

} finally {
  await ctx.close();
}

console.log(`\n──────────────\nRECIBO (navegador real): ${pass} OK, ${fail} fallos`);
process.exit(fail ? 1 : 0);
