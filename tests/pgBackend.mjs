// Backend de pruebas: Postgres real (PGlite) con el esquema real de
// supabase/schema.sql y una imitación mínima de Supabase Auth (roles anon /
// authenticated y auth.uid() a partir del "JWT" de la sesión).
// Las consultas NO filtran por usuario: el aislamiento lo debe imponer RLS.

import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';

const AUTH_STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key, email text unique not null);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema public to anon, authenticated;
  grant usage on schema auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  set timezone = 'UTC';
`;

export async function createServer() {
  const db = new PGlite();
  await db.exec(AUTH_STUB);
  await db.exec(await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));

  /** Ejecuta fn como si fuera una petición con la sesión de uid (o anónima). */
  const as = (uid, fn) => db.transaction(async (tx) => {
    await tx.exec(`set local role ${uid ? 'authenticated' : 'anon'}`);
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid || '']);
    return fn(tx);
  });

  async function createUser(email) {
    const { rows } = await db.query(`insert into auth.users (id, email) values (gen_random_uuid(), $1) returning id`, [email]);
    return rows[0].id;
  }

  const KEYRING_COLS = ['version', 'key_id', 'kdf', 'wrapped_pass', 'wrapped_recovery'];

  /** Imita lo que hace supabase-js + PostgREST para backend.data y backend.keyring */
  function backendFor(uid, { online = () => true } = {}) {
    const guard = () => { if (!online()) throw new Error('Failed to fetch'); };
    return {
      keyring: {
        async get() {
          guard();
          return as(uid, async (tx) => (await tx.query(`select ${KEYRING_COLS.join(',')} from public.keyrings`)).rows[0] || null);
        },
        async create(k) {
          guard();
          await as(uid, (tx) => tx.query(
            `insert into public.keyrings (user_id, ${KEYRING_COLS.join(',')}) values ($1,$2,$3,$4,$5,$6)`,
            [uid, k.version, k.key_id, JSON.stringify(k.kdf), k.wrapped_pass, k.wrapped_recovery]));
        },
        async update(patch) {
          guard();
          const cols = Object.keys(patch).filter((c) => KEYRING_COLS.includes(c));
          const vals = cols.map((c) => (c === 'kdf' ? JSON.stringify(patch[c]) : patch[c]));
          await as(uid, (tx) => tx.query(`update public.keyrings set ${cols.map((c, i) => `${c} = $${i + 1}`).join(', ')}`, vals));
        },
        async remove() {
          guard();
          await as(uid, (tx) => tx.query('delete from public.keyrings')); // RLS: solo la propia
        },
      },
      data: {
        async deleteAll() {
          guard();
          await as(uid, (tx) => tx.query('delete from public.records')); // RLS: solo las propias
        },
        async push(rows) {
          guard();
          await as(uid, async (tx) => {
            for (const r of rows) {
              await tx.query(
                `insert into public.records (user_id, collection, id, data, deleted, modified_at)
                 values ($1, $2, $3, $4, $5, $6)
                 on conflict (user_id, collection, id) do update set
                   user_id = excluded.user_id, data = excluded.data, deleted = excluded.deleted, modified_at = excluded.modified_at`,
                [uid, r.collection, r.id, r.data === null ? null : JSON.stringify(r.data), r.deleted, r.modified_at],
              );
            }
          });
        },
        async pull(since, limit) {
          guard();
          return as(uid, async (tx) => (await tx.query(
            `select collection, id, data, deleted,
                    to_json(modified_at) #>> '{}' as modified_at,
                    to_json(server_updated_at) #>> '{}' as server_updated_at
               from public.records
              where ($1::timestamptz is null or server_updated_at > $1::timestamptz)
              order by server_updated_at
              limit $2`, [since, limit])).rows);
        },
      },
      auth: {
        deleteAccount: () => as(uid, (tx) => tx.query('select public.delete_my_account()')),
      },
    };
  }

  return { db, as, createUser, backendFor };
}

export class MemoryStorage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
}
