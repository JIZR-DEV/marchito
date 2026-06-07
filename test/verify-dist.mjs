/**
 * Verifica el ARTEFACTO empaquetado: descomprime dist/marchito-chrome-vX.zip y
 * lo carga en Chromium real para confirmar que el .zip que se distribuye carga
 * de verdad (atrapa bugs de empaquetado como rutas con "\").
 */
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { rm, mkdir, readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import selfsigned from 'selfsigned';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
const ZIP = join(ROOT, 'dist', `marchito-chrome-v${version}.zip`);
const EXT = join(ROOT, 'build', 'verify-chrome');
const PORT = 8444;

await rm(EXT, { recursive: true, force: true });
await mkdir(EXT, { recursive: true });
execFileSync('powershell', ['-NoProfile', '-Command',
  `Expand-Archive -Path '${ZIP}' -DestinationPath '${EXT}' -Force`], { stdio: 'inherit' });

const FIXTURE = '<!doctype html><meta charset=utf8><div id=v style="position:fixed;inset:0;background:#f39">VIDEO</div>';
const pems = await selfsigned.generate([{ name: 'commonName', value: 'www.youtube.com' }],
  { days: 2, keySize: 2048, algorithm: 'sha256' });
const server = https.createServer({ key: pems.private, cert: pems.cert },
  (_q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end(FIXTURE); });
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

let pass = 0, fail = 0;
const ok = (n, c) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n); } };

const ctx = await chromium.launchPersistentContext('', {
  headless: false, ignoreHTTPSErrors: true,
  args: ['--headless=new', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`,
    '--ignore-certificate-errors', `--host-resolver-rules=MAP www.youtube.com 127.0.0.1:${PORT}`],
});
try {
  const page = await ctx.newPage();
  await page.goto('https://www.youtube.com/shorts/Z', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#marchito-root', { timeout: 10000 });
  ok('el .zip empaquetado carga y el content script inyecta el overlay', true);
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 10000 });
  ok('el service worker del paquete se activa', !!sw);
} finally {
  await ctx.close();
  server.close();
}
console.log(`\n──────────────\nARTEFACTO: ${pass} OK, ${fail} fallos`);
process.exit(fail ? 1 : 0);
