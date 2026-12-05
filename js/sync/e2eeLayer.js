// Capa de cifrado entre el motor de sincronización y el servidor.
// Con el cifrado activo, cifra al subir y descifra al bajar; sin él, deja pasar
// los datos. El almacén local siempre trabaja con datos en claro.
//
// prepare() se llama antes de cada sincronización: consulta si la cuenta tiene
// anillo de claves y si este dispositivo tiene la clave. Si falta, lanza LOCKED.

import { ready, encryptData, decryptData, isEnvelope } from '../crypto/e2ee.js';

export class LockedError extends Error {
  constructor() {
    super('Este dispositivo necesita tu frase de cifrado para sincronizar.');
    this.code = 'LOCKED';
  }
}

export class E2EELayer {
  /**
   * backend: { keyring: { get, create, update, remove }, data: { push, pull, subscribe? } }
   * keys: { get(): Promise<key|null>, set(key), clear() } — clave guardada en este dispositivo
   */
  constructor({ backend, keys }) {
    this.backend = backend;
    this.keys = keys;
    this.mode = 'unknown'; // 'plain' | 'encrypted'
    this.keyring = null;
    this.key = null;
    this.allowPlain = false; // solo durante la migración al activar el cifrado
    this.problems = 0;
    const layer = this;
    this.data = {
      push: (rows) => layer.#push(rows),
      pull: (since, limit) => layer.#pull(since, limit),
      subscribe: backend.data.subscribe
        ? (onRow, onStatus) => backend.data.subscribe((row) => { const r = layer.#decryptRow(row); if (r) onRow(r); }, onStatus)
        : undefined,
    };
  }

  async prepare() {
    this.keyring = await this.backend.keyring.get();
    if (!this.keyring) {
      this.mode = 'plain';
      this.key = null;
      await this.keys.clear(); // se desactivó en otro dispositivo
      return;
    }
    this.mode = 'encrypted';
    await ready();
    const k = this.key?.keyId === this.keyring.key_id ? this.key : await this.keys.get();
    if (!k || k.keyId !== this.keyring.key_id) {
      this.key = null;
      if (k) await this.keys.clear(); // clave de un cifrado anterior
      throw new LockedError();
    }
    this.key = k;
  }

  /** Devuelve y pone a cero el número de elementos que no se pudieron descifrar. */
  takeProblems() { const n = this.problems; this.problems = 0; return n; }

  async #push(rows) {
    if (this.mode === 'encrypted') {
      if (!this.key) throw new LockedError();
      rows = rows.map((r) => (r.data === null ? r : { ...r, data: encryptData(this.key, r.collection, r.id, r.data) }));
    }
    return this.backend.data.push(rows);
  }

  async #pull(since, limit) {
    const rows = await this.backend.data.pull(since, limit);
    // El motor usa la última fila para avanzar el cursor: se conserva aunque se descarte.
    return rows.map((r) => this.#decryptRow(r) ?? { ...r, skip: true });
  }

  #decryptRow(row) {
    if (row.data === null || row.data === undefined) return row;
    if (isEnvelope(row.data)) {
      if (!this.key) { this.problems++; return null; }
      try {
        return { ...row, data: decryptData(this.key, row.collection, row.id, row.data) };
      } catch {
        this.problems++; // manipulado, de otra clave o dañado: nunca se aplica
        return null;
      }
    }
    if (this.mode === 'encrypted' && !this.allowPlain) {
      this.problems++; // con el cifrado activo no se aceptan datos en claro del servidor
      return null;
    }
    return row;
  }
}
