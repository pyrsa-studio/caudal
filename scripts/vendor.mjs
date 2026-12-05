// Copia las librerías de terceros a js/vendor para servirlas sin CDN ni compilación.
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';

const nm = (p) => new URL(`../node_modules/${p}`, import.meta.url);
const dir = new URL('../js/vendor/', import.meta.url);
await mkdir(dir, { recursive: true });

// Supabase (UMD → global `supabase`)
await copyFile(nm('@supabase/supabase-js/dist/umd/supabase.js'), new URL('supabase.js', dir));

// libsodium (ESM). El envoltorio importa "libsodium-sumo": se reescribe a ruta relativa.
await copyFile(nm('libsodium-sumo/dist/modules-sumo-esm/libsodium-sumo.mjs'), new URL('libsodium-sumo.mjs', dir));
const wrapper = await readFile(nm('libsodium-wrappers-sumo/dist/modules-sumo-esm/libsodium-wrappers.mjs'), 'utf8');
if (!wrapper.includes('from"libsodium-sumo"')) throw new Error('Formato inesperado de libsodium-wrappers');
await writeFile(new URL('libsodium-wrappers.mjs', dir), wrapper.replace('from"libsodium-sumo"', 'from"./libsodium-sumo.mjs"'));

console.log('js/vendor actualizado (supabase.js, libsodium-wrappers.mjs, libsodium-sumo.mjs)');
