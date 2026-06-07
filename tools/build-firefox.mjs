/**
 * Genera build/firefox/ con manifest.firefox.json renombrado a manifest.json.
 * Firefox (about:debugging) carga la carpeta buscando un manifest.json.
 * Uso:  node tools/build-firefox.mjs
 */
import { cp, mkdir, copyFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'build', 'firefox');

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

await cp(join(ROOT, 'src'), join(OUT, 'src'), { recursive: true });
await cp(join(ROOT, 'icons'), join(OUT, 'icons'), { recursive: true });
await copyFile(join(ROOT, 'manifest.firefox.json'), join(OUT, 'manifest.json'));

console.log('✓ build/firefox listo. Cárgalo en about:debugging → Cargar complemento temporal → manifest.json');
