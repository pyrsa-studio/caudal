// Genera dist/: la app lista para publicarse como web estática (GitHub Pages u otro).
// Incluye js/env.js con la configuración PÚBLICA de Supabase tomada de .env.
// Se niega a continuar si encuentra una clave secreta.
//
//   npm run build

import { cp, mkdir, rm, writeFile, readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'dist');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));

const url = (process.env.SUPABASE_URL || '').trim();
const key = (process.env.SUPABASE_ANON_KEY || '').trim();
const secret = key.startsWith('sb_secret_') || (() => {
  try { return JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role === 'service_role'; } catch { return false; }
})();
if (secret) { console.error('✖ SUPABASE_ANON_KEY es una clave SECRETA. Usa la clave pública (anon / publishable).'); process.exit(1); }
if (url && !/^https:\/\//.test(url)) { console.error('✖ SUPABASE_URL debe empezar por https:// para publicarse.'); process.exit(1); }
if (!existsSync(join(root, 'js/vendor/supabase.js'))) { console.error('✖ Falta js/vendor: ejecuta npm install.'); process.exit(1); }

await rm(out, { recursive: true, force: true });
await mkdir(out);
for (const f of ['index.html', 'manifest.webmanifest']) await cp(join(root, f), join(out, f));
for (const d of ['css', 'icons', 'js']) await cp(join(root, d), join(out, d), { recursive: true, filter: (src) => !/env(\.example)?\.js$/.test(src) });

const build = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
// Lista de todo lo que se precarga para funcionar sin conexión desde la primera visita.
const files = [];
const walk = async (dir) => {
  for (const e of await readdir(join(out, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) await walk(rel); else files.push(`./${rel}`);
  }
};
await writeFile(join(out, 'js/env.js'), '');
await walk('');
const precache = ['./', ...files.filter((f) => !/\.nojekyll$|icon\.svg$/.test(f)).sort()];
const sw = (await readFile(join(root, 'sw.js'), 'utf8'))
  .replace('__BUILD__', build)
  .replace(/\/\*PRECACHE\*\/[\s\S]*?\/\*END\*\//, JSON.stringify(precache));
await writeFile(join(out, 'sw.js'), sw);
await writeFile(join(out, 'js/env.js'), url && key
  ? `// Configuración PÚBLICA (no es secreta): la seguridad la imponen las reglas del servidor.\nexport const SUPABASE_URL = ${JSON.stringify(url)};\nexport const SUPABASE_ANON_KEY = ${JSON.stringify(key)};\n`
  : 'export {};\n');
await writeFile(join(out, '.nojekyll'), '');

console.log(`✔ dist/ generado (versión ${build}, ${precache.length} archivos para uso sin conexión). Sincronización: ${url ? url : 'no configurada (solo navegador)'}`);
