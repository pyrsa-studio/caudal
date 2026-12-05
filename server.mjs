// Servidor estático mínimo (sin dependencias). Los módulos ES necesitan http://, no file://
// Si existe .env (o variables de entorno), sirve /js/env.js con la configuración
// PÚBLICA de Supabase. Nunca sirve claves secretas.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));

const port = Number(process.env.PORT) || 5173;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

function isSecret(key = '') {
  if (key.startsWith('sb_secret_')) return true;
  try { return JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role === 'service_role'; } catch { return false; }
}

const url = process.env.SUPABASE_URL || '';
let anonKey = process.env.SUPABASE_ANON_KEY || '';
if (isSecret(anonKey)) {
  console.error('⚠️  SUPABASE_ANON_KEY contiene una clave SECRETA de servidor. No se enviará al navegador; usa la clave pública (anon / publishable).');
  anonKey = '';
}
const envModule = url && anonKey
  ? `export const SUPABASE_URL = ${JSON.stringify(url)};\nexport const SUPABASE_ANON_KEY = ${JSON.stringify(anonKey)};\n`
  : null;

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/js/env.js' && (envModule || !existsSync(join(root, 'js/env.js')))) {
    res.writeHead(200, { 'Content-Type': types['.js'], 'Cache-Control': 'no-cache' }).end(envModule || 'export {};\n');
    return;
  }
  const file = normalize(join(root, path === '/' ? 'index.html' : path));
  if (!file.startsWith(root) || /\/\.env|\/node_modules\/|\/supabase\/|\/tests\//.test(file.slice(root.length - 1))) { res.writeHead(404).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('No encontrado');
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`Caudal en http://localhost:${port}`);
  console.log(envModule ? `Sincronización: Supabase (${url})` : 'Sincronización: no configurada (modo solo navegador). Ver README.');
});
