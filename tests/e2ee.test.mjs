// Pruebas del cifrado de extremo a extremo: dos dispositivos de la misma cuenta
// contra Postgres con el esquema y las reglas reales. Datos ficticios.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import sodium from 'libsodium-wrappers-sumo';
import { createServer, MemoryStorage } from './pgBackend.mjs';
import { createStore } from '../js/store.js';
import { SyncEngine } from '../js/sync/syncEngine.js';
import { createE2EE, E2EEController } from '../js/sync/e2eeControl.js';
import { setSodium, createKeyring, encryptData } from '../js/crypto/e2ee.js';

const PASS = 'frase de prueba larga 1';
let server;
const devices = [];
after(async () => { devices.forEach((d) => d.engine.stop()); await server.db.close(); });

before(async () => {
  await sodium.ready;
  setSodium(sodium);
  server = await createServer();
});

async function device(uid, { storage = new MemoryStorage() } = {}) {
  const net = { up: true };
  const store = createStore(storage);
  store.load(null);
  store.switchSpace(uid);
  const backend = server.backendFor(uid, { online: () => net.up });
  const { layer, syncBackend } = createE2EE({ backend, store });
  const engine = new SyncEngine({ backend: syncBackend, store, isOnline: () => net.up });
  const e2ee = new E2EEController({ backend, store, engine, layer });
  devices.push({ engine });
  await engine.start();
  return { store, engine, e2ee, layer, backend, net, storage, sync: () => engine.flush() };
}

const names = (store, c = 'assets') => store.get()[c].map((x) => x.name).sort();
const serverText = async (uid) => (await server.as(uid, (tx) => tx.query('select data::text as t from public.records'))).rows.map((r) => r.t ?? '').join('\n');
const asset = (id, name, value = 100) => ({ id, kind: 'bank', name, valuation: 'manual', value, currency: 'EUR' });

test('activar en A: el servidor solo guarda sobres cifrados; B queda bloqueado hasta poner la frase', async () => {
  const uid = await server.createUser('e1@example.test');
  const A = await device(uid);
  A.store.upsert('assets', asset('a1', 'Cuenta secreta'));
  A.store.updateSettings({ baseCurrency: 'USD', providers: { finnhub: { enabled: true, apiKey: 'CLAVE-LOCAL' } } });
  await A.sync();
  assert.match(await serverText(uid), /Cuenta secreta/);

  const code = await A.e2ee.enable(PASS);
  assert.match(code, /^([A-Z2-9]{4}-){7}[A-Z2-9]{4}$/);
  assert.equal(A.engine.state, 'synced');
  assert.equal(A.layer.mode, 'encrypted');
  const txt = await serverText(uid);
  assert.doesNotMatch(txt, /Cuenta secreta|USD|finnhub|CLAVE-LOCAL/);
  assert.ok((await server.as(uid, (tx) => tx.query('select data from public.records where data is not null'))).rows.every((r) => r.data.enc === 1));

  const B = await device(uid);
  assert.equal(B.engine.state, 'locked');
  assert.deepEqual(names(B.store), []);
  await assert.rejects(B.e2ee.unlock({ passphrase: 'frase equivocada 123' }), /no son correctos/);
  await B.e2ee.unlock({ passphrase: PASS });
  assert.equal(B.engine.state, 'synced');
  assert.deepEqual(names(B.store), ['Cuenta secreta']);
  assert.equal(B.store.get().settings.baseCurrency, 'USD');

  // Y los cambios siguen viajando cifrados en ambos sentidos
  B.store.upsert('assets', asset('b1', 'Desde B'));
  await B.sync(); await A.sync();
  assert.deepEqual(names(A.store), ['Cuenta secreta', 'Desde B']);
  assert.doesNotMatch(await serverText(uid), /Desde B/);

  // La clave se recuerda en el dispositivo (recargar no pide la frase)
  const B2 = await device(uid, { storage: B.storage });
  assert.equal(B2.engine.state, 'synced');
  [A, B, B2].forEach((d) => d.engine.stop());
});

test('el servidor rechaza datos en claro con cifrado activo y sobres sin cifrado activo', async () => {
  const uid = await server.createUser('e2@example.test');
  const raw = server.backendFor(uid);
  const row = { collection: 'assets', id: 'x', deleted: false, modified_at: new Date().toISOString() };
  const { keyring, key } = await createKeyring(PASS);
  await assert.rejects(raw.data.push([{ ...row, data: encryptData(key, 'assets', 'x', { name: 'n' }) }]), /E2EE_DISABLED/);
  await raw.keyring.create(keyring);
  await assert.rejects(raw.data.push([{ ...row, data: { name: 'en claro' } }]), /E2EE_REQUIRED/);
  const other = await createKeyring(PASS);
  await assert.rejects(raw.data.push([{ ...row, data: encryptData(other.key, 'assets', 'x', { name: 'n' }) }]), /E2EE_REQUIRED/, 'clave distinta de la vigente');
  await raw.data.push([{ ...row, data: encryptData(key, 'assets', 'x', { name: 'n' }) }]);
  // Otra persona no puede leer ni sustituir el anillo de claves
  const intruder = await server.createUser('intruso@example.test');
  const evil = server.backendFor(intruder);
  assert.equal(await evil.keyring.get(), null);
  await evil.keyring.update({ wrapped_pass: 'x.y' }); // RLS: no afecta a nadie
  assert.equal((await raw.keyring.get()).wrapped_pass, keyring.wrapped_pass);
  await assert.rejects(server.as(intruder, (tx) => tx.query(
    'insert into public.keyrings (user_id, version, key_id, kdf, wrapped_pass, wrapped_recovery) values ($1,1,$2,$3,$4,$5)',
    [uid, 'k', '{}', 'a', 'b'])));
});

test('si el servidor cambia un sobre de sitio o lo altera, se detecta y no se aplica', async () => {
  const uid = await server.createUser('e3@example.test');
  const A = await device(uid);
  A.store.upsert('assets', asset('a1', 'Uno', 1));
  A.store.upsert('assets', asset('a2', 'Dos', 2));
  await A.e2ee.enable(PASS);
  // El "servidor" copia el sobre de a1 sobre a2 (sin poder leerlo)
  await server.db.query(`update public.records r set data = (select data from public.records where id = 'a1' and user_id = $1), modified_at = now()
                          where r.id = 'a2' and r.user_id = $1`, [uid]);
  const B = await device(uid);
  await B.e2ee.unlock({ passphrase: PASS });
  assert.equal(B.engine.state, 'error');
  assert.match(B.engine.error, /no se pudo descifrar/);
  assert.deepEqual(names(B.store), ['Uno'], 'a2 manipulado no se aplica');
  // Un sobre en claro inyectado tampoco
  await server.db.query(`alter table public.records disable trigger user`);
  await server.db.query(`update public.records set data = '{"name":"Inyectado"}', modified_at = now() where id = 'a1' and user_id = $1`, [uid]);
  await server.db.query(`alter table public.records enable trigger user`);
  await B.sync();
  assert.equal(B.engine.state, 'error');
  assert.deepEqual(names(B.store), ['Uno']);
  [A, B].forEach((d) => d.engine.stop());
});

test('código de recuperación: exige frase nueva; un código nuevo invalida el anterior; cambiar la frase', async () => {
  const uid = await server.createUser('e4@example.test');
  const A = await device(uid);
  A.store.upsert('assets', asset('a1', 'Recuperable'));
  const code1 = await A.e2ee.enable(PASS);

  const B = await device(uid);
  await assert.rejects(B.e2ee.unlock({ recoveryCode: code1, newPassphrase: 'corta' }), /al menos 12/);
  await assert.rejects(B.e2ee.unlock({ recoveryCode: code1.replace(/^..../, 'AAAA'), newPassphrase: 'otra frase larga 2' }), /no son correctos/);
  await B.e2ee.unlock({ recoveryCode: code1.toLowerCase().replace(/-/g, ' '), newPassphrase: 'otra frase larga 2' });
  assert.deepEqual(names(B.store), ['Recuperable']);

  const C = await device(uid);
  await assert.rejects(C.e2ee.unlock({ passphrase: PASS }), /no son correctos/, 'la frase antigua ya no sirve');
  await C.e2ee.unlock({ passphrase: 'otra frase larga 2' });

  const code2 = await C.e2ee.newRecoveryCode('otra frase larga 2');
  assert.notEqual(code2, code1);
  const D = await device(uid);
  await assert.rejects(D.e2ee.unlock({ recoveryCode: code1, newPassphrase: 'tercera frase larga' }), /no son correctos/);
  await C.e2ee.changePassphrase('otra frase larga 2', 'tercera frase larga');
  await D.e2ee.unlock({ passphrase: 'tercera frase larga' });
  assert.deepEqual(names(D.store), ['Recuperable']);
  // A sigue funcionando sin pedir nada (la clave de datos no cambia)
  A.store.upsert('assets', asset('a2', 'Sigue'));
  await A.sync(); await D.sync();
  assert.deepEqual(names(D.store), ['Recuperable', 'Sigue']);
  [A, B, C, D].forEach((d) => d.engine.stop());
});

test('un servidor no puede rebajar los parámetros de Argon2 del anillo', async () => {
  const uid = await server.createUser('e5@example.test');
  const A = await device(uid);
  await A.e2ee.enable(PASS);
  await server.db.query(`update public.keyrings set kdf = jsonb_set(kdf, '{ops}', '1') where user_id = $1`, [uid]);
  const B = await device(uid);
  await assert.rejects(B.e2ee.unlock({ passphrase: PASS }), /parámetros no válidos/);
  A.engine.stop(); B.engine.stop();
});

test('sin conexión con cifrado activo: se guarda en local y se sube cifrado al volver', async () => {
  const uid = await server.createUser('e6@example.test');
  const A = await device(uid);
  await A.e2ee.enable(PASS);
  A.net.up = false;
  A.store.upsert('assets', asset('off', 'Hecho sin red'));
  await A.sync();
  assert.equal(A.engine.state, 'offline');
  A.net.up = true;
  await A.sync();
  assert.equal(A.engine.state, 'synced');
  assert.doesNotMatch(await serverText(uid), /Hecho sin red/);
  A.engine.stop();
});

test('desactivar en un dispositivo: todo vuelve en claro y el otro lo sigue sin pedir nada', async () => {
  const uid = await server.createUser('e7@example.test');
  const A = await device(uid);
  A.store.upsert('assets', asset('a1', 'Visible otra vez'));
  await A.e2ee.enable(PASS);
  const B = await device(uid);
  await B.e2ee.unlock({ passphrase: PASS });
  await assert.rejects(A.e2ee.disable('frase equivocada 123'), /no son correctos/);
  await A.e2ee.disable(PASS);
  assert.equal(A.layer.mode, 'plain');
  assert.equal(A.store.localKey.get(), null);
  assert.match(await serverText(uid), /Visible otra vez/);
  assert.doesNotMatch(await serverText(uid), /"enc"/);
  await B.sync();
  assert.equal(B.engine.state, 'synced');
  assert.equal(B.store.localKey.get(), null, 'B olvida la clave antigua');
  B.store.upsert('assets', asset('b1', 'Tras desactivar'));
  await B.sync(); await A.sync();
  assert.deepEqual(names(A.store), ['Tras desactivar', 'Visible otra vez']);
  [A, B].forEach((d) => d.engine.stop());
});

test('sin frase ni código: restablecer con los datos de este dispositivo', async () => {
  const uid = await server.createUser('e8@example.test');
  const A = await device(uid);
  A.store.upsert('assets', asset('a1', 'Solo en A'));
  await A.e2ee.enable(PASS);
  const B = await device(uid); // bloqueado y vacío
  B.store.upsert('assets', asset('b1', 'Hecho en B bloqueado'));
  await B.e2ee.resetWithLocalData();
  assert.equal(B.engine.state, 'synced');
  assert.equal(await B.backend.keyring.get(), null);
  const txt = await serverText(uid);
  assert.match(txt, /Hecho en B bloqueado/);
  assert.doesNotMatch(txt, /"enc"/);
  // A detecta que el cifrado ya no existe, olvida su clave y sigue en claro
  await A.sync();
  assert.equal(A.layer.mode, 'plain');
  assert.equal(A.store.localKey.get(), null);
  [A, B].forEach((d) => d.engine.stop());
});

test('borrar la cuenta elimina también el anillo de claves', async () => {
  const uid = await server.createUser('e9@example.test');
  const A = await device(uid);
  await A.e2ee.enable(PASS);
  A.engine.stop();
  await A.backend.auth.deleteAccount();
  const { rows } = await server.db.query('select count(*)::int as n from public.keyrings where user_id = $1', [uid]);
  assert.equal(rows[0].n, 0);
});

test('ingresos, compras de inversión y costes de compra viajan cifrados entre dispositivos', async () => {
  const uid = await server.createUser('e-finanzas@example.test');
  const A = await device(uid);
  await A.e2ee.enable(PASS);
  A.store.upsert('assets', { id: 'inv1', kind: 'fund', name: 'Fondo ejemplo', valuation: 'manual', value: 1200, currency: 'EUR', costBasis: 1000 });
  A.store.upsert('movements', { id: 'in1', type: 'income', merchant: 'Nómina ejemplo', category: 'Nómina', amount: 3450, currency: 'EUR', date: '2026-12-01' });
  A.store.upsert('movements', { id: 'buy1', type: 'buy', assetId: 'inv1', amount: 300, currency: 'EUR', date: '2026-12-02' });
  await A.sync();
  assert.equal(A.engine.state, 'synced');
  assert.doesNotMatch(await serverText(uid), /Nómina ejemplo|Fondo ejemplo|costBasis|3450|income|buy/);
  const B = await device(uid);
  await B.e2ee.unlock({ passphrase: PASS });
  assert.equal(B.store.find('assets', 'inv1').costBasis, 1000);
  assert.deepEqual(B.store.get().movements.map((m) => m.type).sort(), ['buy', 'income']);
});
