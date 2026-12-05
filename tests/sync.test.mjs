// Pruebas de sincronización: dos dispositivos de la misma cuenta, una segunda
// persona, modo sin conexión, conflictos y reglas de seguridad en el servidor.
// Datos ficticios. Ejecuta: npm test

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, MemoryStorage } from './pgBackend.mjs';
import { createStore } from '../js/store.js';
import { SyncEngine } from '../js/sync/syncEngine.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server, ana, bea;

/** Un "dispositivo": almacenamiento propio, almacén y motor con conexión simulable. */
function device(uid, { storage = new MemoryStorage() } = {}) {
  const net = { up: true };
  const store = createStore(storage);
  store.load(null);
  store.switchSpace(uid);
  const engine = new SyncEngine({ backend: server.backendFor(uid, { online: () => net.up }), store, isOnline: () => net.up });
  engine.active = true; // sin temporizadores: las pruebas llaman a syncNow() a mano
  engine.space = uid;
  return { store, engine, net, storage, sync: () => engine.syncNow() };
}

const names = (store, c) => store.get()[c].map((x) => x.name).sort();

before(async () => {
  server = await createServer();
  ana = await server.createUser('ana@example.test');
  bea = await server.createUser('bea@example.test');
});

test('los cambios viajan entre dos dispositivos de la misma cuenta, en ambos sentidos', async () => {
  const A = device(ana), B = device(ana);
  A.store.upsert('assets', { id: 'a1', kind: 'bank', name: 'Cuenta prueba', valuation: 'manual', value: 1000, currency: 'EUR' });
  A.store.upsert('debts', { id: 'd1', kind: 'loan', name: 'Préstamo prueba', balance: 500, currency: 'EUR' });
  A.store.upsert('subscriptions', { id: 's1', name: 'Servicio prueba', amount: 9.99, frequency: 'monthly', nextDate: '2026-12-20', active: true });
  A.store.recordSnapshot({ assets: 1000, debts: 500, net: 500 }, { hasDemo: false });
  A.store.updateSettings({ baseCurrency: 'USD', providers: { finnhub: { enabled: true, apiKey: 'CLAVE-SOLO-A' } } });
  assert.equal(A.store.pendingCount(), 5);
  await A.sync();
  assert.equal(A.engine.state, 'synced');
  assert.equal(A.store.pendingCount(), 0);

  await B.sync();
  assert.deepEqual(names(B.store, 'assets'), ['Cuenta prueba']);
  assert.deepEqual(names(B.store, 'debts'), ['Préstamo prueba']);
  assert.deepEqual(names(B.store, 'subscriptions'), ['Servicio prueba']);
  assert.equal(B.store.get().history.length, 1);
  assert.equal(B.store.get().settings.baseCurrency, 'USD');
  assert.equal(B.store.get().settings.providers.finnhub.enabled, true);
  assert.equal(B.store.get().settings.providers.finnhub.apiKey ?? '', '', 'la clave API no viaja');

  await sleep(5);
  B.store.upsert('assets', { ...B.store.find('assets', 'a1'), value: 1500 });
  B.store.remove('debts', 'd1');
  await B.sync();
  await A.sync();
  assert.equal(A.store.find('assets', 'a1').value, 1500);
  assert.deepEqual(names(A.store, 'debts'), []);
});

test('la clave API se queda en el dispositivo y no llega nunca al servidor', async () => {
  const { rows } = await server.db.query(`select data::text as t from public.records`);
  assert.ok(rows.every((r) => !/apiKey|CLAVE-SOLO-A/.test(r.t ?? '')));
});

test('los datos sobreviven a recargar la app (incluidos los cambios pendientes)', async () => {
  const storage = new MemoryStorage();
  const A = device(ana, { storage });
  await A.sync();
  A.net.up = false;
  A.store.upsert('assets', { id: 'a-offline', kind: 'cash', name: 'Efectivo sin conexión', valuation: 'manual', value: 50, currency: 'EUR' });
  await A.sync();
  assert.equal(A.engine.state, 'offline');

  const reloaded = createStore(storage);
  reloaded.load(); // recuerda el espacio activo
  assert.equal(reloaded.space(), ana);
  assert.ok(reloaded.find('assets', 'a-offline'));
  assert.equal(reloaded.pendingCount(), 1, 'el cambio pendiente sigue en cola tras recargar');
});

test('sin conexión se sigue trabajando y al reconectar se sube lo pendiente', async () => {
  const A = device(ana), B = device(ana);
  await A.sync(); await B.sync();
  A.net.up = false;
  A.store.upsert('assets', { id: 'a2', kind: 'other', name: 'Bien offline', valuation: 'manual', value: 10, currency: 'EUR' });
  A.store.upsert('assets', { ...A.store.find('assets', 'a1'), name: 'Cuenta renombrada offline' });
  await A.sync();
  assert.equal(A.engine.status().state, 'offline');
  assert.equal(A.engine.status().pending, 2);

  A.net.up = true;
  await A.sync();
  assert.equal(A.engine.status().state, 'synced');
  assert.equal(A.engine.status().pending, 0);
  await B.sync();
  assert.ok(B.store.find('assets', 'a2'));
  assert.equal(B.store.find('assets', 'a1').name, 'Cuenta renombrada offline');
});

test('conflicto: gana la modificación más reciente en todos los dispositivos', async () => {
  const A = device(ana), B = device(ana);
  await A.sync(); await B.sync();
  A.net.up = false; B.net.up = false;
  A.store.upsert('assets', { ...A.store.find('assets', 'a2'), value: 111 });
  await sleep(10);
  B.store.upsert('assets', { ...B.store.find('assets', 'a2'), value: 222 }); // más reciente
  B.net.up = true; await B.sync();
  A.net.up = true; await A.sync(); // A sube un cambio más antiguo: el servidor lo ignora
  await B.sync();
  assert.equal(A.store.find('assets', 'a2').value, 222);
  assert.equal(B.store.find('assets', 'a2').value, 222);
  assert.equal(A.store.pendingCount(), 0);
});

test('los datos de demostración no se sincronizan', async () => {
  const A = device(ana), B = device(ana);
  A.store.loadDemo();
  A.store.recordSnapshot({ assets: 1, debts: 0, net: 1 }, { hasDemo: true });
  await A.sync();
  await B.sync();
  assert.ok(!B.store.get().assets.some((x) => x.demo));
  const { rows } = await server.db.query(`select count(*)::int as n from public.records where id like 'demo-%'`);
  assert.equal(rows[0].n, 0);
});

test('otra persona no ve ni puede tocar los datos ajenos (RLS en el servidor)', async () => {
  const C = device(bea);
  await C.sync();
  assert.equal(C.store.get().assets.length, 0, 'la segunda cuenta empieza vacía');

  // Ataques directos con la sesión de Bea, sin pasar por la interfaz:
  const seen = await server.as(bea, (tx) => tx.query(`select * from public.records where user_id = $1`, [ana]));
  assert.equal(seen.rows.length, 0, 'no puede leer filas de Ana ni filtrando por su id');

  await assert.rejects(
    server.as(bea, (tx) => tx.query(`insert into public.records (user_id, collection, id, data, modified_at) values ($1, 'assets', 'x', '{}', now())`, [ana])),
    /row-level security/, 'no puede escribir en nombre de Ana');

  const upd = await server.as(bea, (tx) => tx.query(`update public.records set data = '{"name":"hackeado"}' where user_id = $1`, [ana]));
  assert.equal(upd.affectedRows ?? 0, 0, 'no puede modificar filas de Ana');
  const del = await server.as(bea, (tx) => tx.query(`delete from public.records where user_id = $1`, [ana]));
  assert.equal(del.affectedRows ?? 0, 0, 'no puede borrar filas de Ana');

  await assert.rejects(server.as(null, (tx) => tx.query(`select * from public.records`)), /permission denied/, 'sin sesión no hay acceso');
  await assert.rejects(server.as(null, (tx) => tx.query(`select public.delete_my_account()`)), /permission denied/);

  // Bea escribe lo suyo sin afectar a Ana
  C.store.upsert('assets', { id: 'b1', kind: 'cash', name: 'Efectivo de Bea', valuation: 'manual', value: 5, currency: 'EUR' });
  await C.sync();
  const A = device(ana); await A.sync();
  assert.ok(!A.store.find('assets', 'b1'));
});

test('el servidor rechaza claves API y escrituras antiguas, y limita relojes adelantados', async () => {
  await assert.rejects(
    server.as(ana, (tx) => tx.query(`insert into public.records (collection, id, data, modified_at) values ('settings', 'preferences', '{"providers":{"finnhub":{"apiKey":"x"}}}', now())`)),
    /claves API/);
  await server.as(ana, (tx) => tx.query(`insert into public.records (collection, id, data, modified_at) values ('assets', 'future', '{"name":"f"}', now() + interval '10 years')`));
  const { rows } = await server.as(ana, (tx) => tx.query(`select modified_at < now() + interval '1 minute' as ok from public.records where id = 'future'`));
  assert.equal(rows[0].ok, true);
});

test('eliminar la cuenta borra sus datos y su usuario, y nada de otras personas', async () => {
  const beaBefore = (await server.db.query(`select count(*)::int n from public.records where user_id = $1`, [bea])).rows[0].n;
  assert.ok(beaBefore > 0);
  await server.backendFor(ana).auth.deleteAccount();
  const left = (await server.db.query(`select count(*)::int n from public.records where user_id = $1`, [ana])).rows[0].n;
  const user = (await server.db.query(`select count(*)::int n from auth.users where id = $1`, [ana])).rows[0].n;
  const beaAfter = (await server.db.query(`select count(*)::int n from public.records where user_id = $1`, [bea])).rows[0].n;
  assert.equal(left, 0);
  assert.equal(user, 0);
  assert.equal(beaAfter, beaBefore);
});

test('una sincronización en curso no escribe en otro espacio si se cierra sesión a mitad', async () => {
  const dan = await server.createUser('dan@example.test');
  const A = device(dan);
  A.store.upsert('assets', { id: 'x1', kind: 'cash', name: 'Dato de Dan', valuation: 'manual', value: 1, currency: 'EUR' });
  await A.sync();
  const B = device(dan);
  const slow = B.engine.backend.data.pull;
  B.engine.backend.data.pull = async (...a) => { const r = await slow(...a); B.engine.stop(); B.store.switchSpace(null); return r; };
  await B.sync();
  assert.ok(!B.store.find('assets', 'x1'), 'nada de la cuenta acaba en el espacio sin cuenta');
});

test('pasar los datos locales sin cuenta a una cuenta nueva', async () => {
  const storage = new MemoryStorage();
  const store = createStore(storage);
  store.load(null);
  store.clearDemo();
  store.upsert('assets', { id: 'loc1', kind: 'bank', name: 'Cuenta local', valuation: 'manual', value: 1, currency: 'EUR' });
  store.updateSettings({ baseCurrency: 'GBP', providers: { twelvedata: { enabled: true, apiKey: 'CLAVE-LOCAL' } } });
  const carla = await server.createUser('carla@example.test');
  assert.equal(store.localDataSummary().count, 1);
  store.switchSpace(carla);
  assert.equal(store.get().settings.providers.twelvedata.apiKey, 'CLAVE-LOCAL', 'las claves del dispositivo se conservan');
  store.adoptLocalData();
  assert.equal(store.localDataSummary().count, 0, 'el espacio sin cuenta queda vacío');
  const engine = new SyncEngine({ backend: server.backendFor(carla), store, isOnline: () => true });
  engine.active = true;
  engine.space = carla;
  await engine.syncNow();
  const { rows } = await server.db.query(`select id from public.records where user_id = $1 and collection = 'assets'`, [carla]);
  assert.deepEqual(rows.map((r) => r.id), ['loc1']);
  const prefs = await server.db.query(`select data from public.records where user_id = $1 and collection = 'settings'`, [carla]);
  assert.equal(prefs.rows[0].data.baseCurrency, 'GBP', 'las preferencias pasan a la cuenta');
  assert.equal(prefs.rows[0].data.providers.twelvedata.enabled, true);
  assert.ok(!JSON.stringify(prefs.rows[0].data).includes('CLAVE-LOCAL'));
  // Al cerrar sesión se borra la copia local de la cuenta
  store.switchSpace(null);
  store.wipeSpace(carla);
  assert.equal(store.hasSpace(carla), false);
});
