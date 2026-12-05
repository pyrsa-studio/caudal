// SIMULADOR DE SUPABASE SOLO PARA PRUEBAS LOCALES. NO ES SEGURO NI APTO PARA DATOS REALES.
//
// Imita el subconjunto de la API de Supabase que usa Caudal (Auth + PostgREST
// para las tablas records y keyrings y la función delete_my_account) sobre Postgres en
// memoria (PGlite) con el esquema y las reglas RLS reales de supabase/schema.sql.
// Sirve para probar la app de punta a punta con la librería oficial supabase-js
// sin crear un proyecto. Sin tiempo real (la app recurre a la consulta periódica).
//
//   node tests/supabase-stub.mjs        → http://127.0.0.1:54321
//   y en .env: SUPABASE_URL=http://127.0.0.1:54321  SUPABASE_ANON_KEY=stub-anon-key
//
// Los datos se pierden al parar el proceso.

import { createServer as createHttp } from 'node:http';
import { randomBytes } from 'node:crypto';
import { createServer } from './pgBackend.mjs';

const PORT = Number(process.env.STUB_PORT) || 54321;
const server = await createServer();
const users = new Map(); // email → { id, password }
const tokens = new Map(); // access/refresh token → user id
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

function session(user) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const access = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: user.id, email: user.email, role: 'authenticated', exp, aud: 'authenticated' })}.${randomBytes(8).toString('base64url')}`;
  const refresh = randomBytes(16).toString('hex');
  tokens.set(access, user.id); tokens.set(refresh, user.id);
  return { access_token: access, refresh_token: refresh, token_type: 'bearer', expires_in: 3600, expires_at: exp, user: userJson(user) };
}
const userJson = (u) => ({ id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, email_confirmed_at: new Date().toISOString(), app_metadata: { provider: 'email' }, user_metadata: {}, identities: [], created_at: new Date().toISOString() });
const byId = (id) => [...users.values()].find((u) => u.id === id);

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'Access-Control-Expose-Headers': 'Content-Range',
    ...headers,
  });
  res.end(body === undefined ? '' : JSON.stringify(body));
}
const authErr = (res, status, msg) => send(res, status, { error: 'invalid_grant', error_description: msg, msg, message: msg, code: status });

async function readBody(req) {
  let raw = '';
  for await (const c of req) raw += c;
  return raw ? JSON.parse(raw) : {};
}

function caller(req) {
  const h = req.headers.authorization || '';
  const t = h.replace(/^Bearer\s+/i, '');
  return tokens.get(t) || null;
}

createHttp(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') return send(res, 204);
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    if (req.headers.apikey !== 'stub-anon-key') return send(res, 401, { message: 'Invalid API key' });

    // ---------- Auth ----------
    if (p === '/auth/v1/signup' && req.method === 'POST') {
      const { email, password } = await readBody(req);
      if (users.has(email)) return authErr(res, 422, 'User already registered');
      if (!password || password.length < 6) return authErr(res, 422, 'Password should be at least 6 characters');
      const id = await server.createUser(email);
      const u = { id, email, password };
      users.set(email, u);
      return send(res, 200, session(u)); // confirmación automática en el simulador
    }
    if (p === '/auth/v1/token' && req.method === 'POST') {
      const body = await readBody(req);
      if (url.searchParams.get('grant_type') === 'password') {
        const u = users.get(body.email);
        if (!u || u.password !== body.password) return authErr(res, 400, 'Invalid login credentials');
        return send(res, 200, session(u));
      }
      if (url.searchParams.get('grant_type') === 'refresh_token') {
        const u = byId(tokens.get(body.refresh_token));
        if (!u) return authErr(res, 400, 'Invalid Refresh Token');
        return send(res, 200, session(u));
      }
    }
    if (p === '/auth/v1/user') {
      const u = byId(caller(req));
      if (!u) return authErr(res, 401, 'invalid JWT');
      if (req.method === 'PUT') { const b = await readBody(req); if (b.password) u.password = b.password; }
      return send(res, 200, userJson(u));
    }
    if (p === '/auth/v1/logout') return send(res, 204);
    if (p === '/auth/v1/recover') return send(res, 200, {});

    // ---------- PostgREST ----------
    const uid = caller(req);
    if (p === '/rest/v1/records' && req.method === 'GET') {
      if (!uid) return send(res, 401, { message: 'JWT required', code: 'PGRST301' });
      const gt = url.searchParams.get('server_updated_at')?.replace(/^gt\./, '') || null;
      const limit = Number(url.searchParams.get('limit')) || 1000;
      const rows = await server.backendFor(uid).data.pull(gt, limit);
      return send(res, 200, rows);
    }
    if (p === '/rest/v1/records' && req.method === 'POST') {
      if (!uid) return send(res, 401, { message: 'JWT required', code: 'PGRST301' });
      const body = await readBody(req);
      const rows = Array.isArray(body) ? body : [body];
      // Como PostgREST: inserta con el user_id que envía el cliente; RLS decide.
      await server.as(uid, async (tx) => {
        for (const r of rows) {
          await tx.query(
            `insert into public.records (user_id, collection, id, data, deleted, modified_at) values ($1,$2,$3,$4,$5,$6)
             on conflict (user_id, collection, id) do update set user_id = excluded.user_id, data = excluded.data, deleted = excluded.deleted, modified_at = excluded.modified_at`,
            [r.user_id, r.collection, r.id, r.data === null ? null : JSON.stringify(r.data), r.deleted, r.modified_at]);
        }
      });
      return send(res, 201);
    }
    if (p === '/rest/v1/records' && req.method === 'DELETE') {
      if (!uid) return send(res, 401, { message: 'JWT required', code: 'PGRST301' });
      await server.backendFor(uid).data.deleteAll(); // RLS: solo las propias
      return send(res, 204);
    }
    if (p === '/rest/v1/keyrings') {
      if (!uid) return send(res, 401, { message: 'JWT required', code: 'PGRST301' });
      const kr = server.backendFor(uid).keyring;
      if (req.method === 'GET') {
        const row = await kr.get();
        if (/vnd\.pgrst\.object/.test(req.headers.accept || '')) {
          return row ? send(res, 200, row) : send(res, 406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: 'The result contains 0 rows' });
        }
        return send(res, 200, row ? [row] : []);
      }
      if (req.method === 'POST') {
        const k = await readBody(req);
        // Como PostgREST: el user_id lo pone el cliente; RLS decide.
        await server.as(uid, (tx) => tx.query(
          'insert into public.keyrings (user_id, version, key_id, kdf, wrapped_pass, wrapped_recovery) values ($1,$2,$3,$4,$5,$6)',
          [k.user_id, k.version, k.key_id, JSON.stringify(k.kdf), k.wrapped_pass, k.wrapped_recovery]));
        return send(res, 201);
      }
      if (req.method === 'PATCH') { await kr.update(await readBody(req)); return send(res, 204); }
      if (req.method === 'DELETE') { await kr.remove(); return send(res, 204); }
    }
    if (p === '/rest/v1/rpc/delete_my_account' && req.method === 'POST') {
      if (!uid) return send(res, 401, { message: 'JWT required', code: 'PGRST301' });
      await server.backendFor(uid).auth.deleteAccount();
      for (const [email, u] of users) if (u.id === uid) users.delete(email);
      for (const [t, id] of tokens) if (id === uid) tokens.delete(t);
      return send(res, 204);
    }
    return send(res, 404, { message: `No simulado: ${req.method} ${p}` });
  } catch (e) {
    return send(res, 400, { message: e.message, code: e.code });
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Simulador de Supabase (solo pruebas) en http://127.0.0.1:${PORT}`));
