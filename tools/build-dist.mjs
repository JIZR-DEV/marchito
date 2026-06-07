/**
 * Empaqueta Marchito para distribución:
 *   dist/marchito-chrome-vX.zip   (manifest.json de Chromium)
 *   dist/marchito-firefox-vX.zip  (manifest.firefox.json renombrado a manifest.json)
 *
 * Usa JSZip para garantizar rutas con "/" dentro del ZIP (Compress-Archive de
 * Windows usa "\", lo que rompe la carga de la extensión).
 *   node tools/build-dist.mjs
 */
import { writeFile, mkdir, rm, readFile, readdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';
import { createRequire } from 'node:module';

const JSZip = createRequire(import.meta.url)('jszip');

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const { version } = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));

await rm(DIST, { recursive: true, force: true });
await mkdir(DIST, { recursive: true });

// Lista recursiva de archivos con su ruta relativa en POSIX (siempre "/").
async function walk(dir, base = dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(...await walk(full, base));
    else out.push({ full, name: relative(base, full).split('\\').join('/') });
  }
  return out;
}

async function build(label, manifestSrc) {
  const zip = new JSZip();
  zip.file('manifest.json', await readFile(join(ROOT, manifestSrc)));
  for (const dir of ['icons', 'src']) {
    for (const f of await walk(join(ROOT, dir), ROOT)) {
      zip.file(f.name, await readFile(f.full));
    }
  }
  const buf = await zip.generateAsync({
    type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 },
  });
  const out = join(DIST, `marchito-${label}-v${version}.zip`);
  await writeFile(out, buf);
  const { size } = await stat(out);
  console.log(`✓ ${out}  (${(size / 1024).toFixed(1)} KB)`);
}

await build('chrome', 'manifest.json');
await build('firefox', 'manifest.firefox.json');
console.log('Listos para subir a Chrome Web Store / addons.mozilla.org.');
