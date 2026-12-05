// Activar, desbloquear, cambiar y desactivar el cifrado de extremo a extremo.
// Sin dependencias del navegador: se prueba en Node contra Postgres.

import {
  createKeyring, unlockWithPassphrase, unlockWithRecovery, rewrapPassphrase, rewrapRecovery,
  serializeKey, deserializeKey,
} from '../crypto/e2ee.js';
import { E2EELayer } from './e2eeLayer.js';

export const MIN_PASSPHRASE = 12;

/** Une la capa de cifrado con el backend real y la clave guardada en el dispositivo. */
export function createE2EE({ backend, store }) {
  const layer = new E2EELayer({
    backend,
    keys: {
      get: async () => { const t = store.localKey.get(); return t ? deserializeKey(t) : null; },
      set: async (key) => store.localKey.set(serializeKey(key)),
      clear: async () => store.localKey.clear(),
    },
  });
  // Lo que ve el motor de sincronización
  const syncBackend = {
    prepare: () => layer.prepare(),
    takeProblems: () => layer.takeProblems(),
    data: layer.data,
  };
  return { layer, syncBackend };
}

function checkPassphrase(p) {
  if (!p || p.length < MIN_PASSPHRASE) throw new Error(`La frase de cifrado debe tener al menos ${MIN_PASSPHRASE} caracteres.`);
}

export class E2EEController {
  constructor({ backend, store, engine, layer }) {
    Object.assign(this, { backend, store, engine, layer });
    this.busy = null;
  }

  status() {
    return { mode: this.layer.mode, locked: this.engine.state === 'locked', busy: this.busy };
  }

  async #run(label, fn) {
    if (this.busy) throw new Error('Ya hay una operación de cifrado en curso.');
    this.busy = label;
    this.engine.dispatchEvent(new Event('change'));
    try { return await fn(); } finally {
      this.busy = null;
      if (!this.engine.active) this.engine.start();
      this.engine.dispatchEvent(new Event('change'));
    }
  }

  /** Sincroniza y exige que termine bien (sin errores ni elementos rechazados). */
  async #syncOrThrow(what) {
    if (!this.engine.active) await this.engine.start(); else await this.engine.flush();
    await this.engine.flush();
    if (this.engine.state !== 'synced') throw new Error(`${what}: ${this.engine.error || this.engine.state}`);
  }

  /** Activa el cifrado. Devuelve el código de recuperación (se muestra una sola vez). */
  enable(passphrase) {
    checkPassphrase(passphrase);
    return this.#run('Activando el cifrado…', async () => {
      await this.#syncOrThrow('No se pudo sincronizar antes de activar el cifrado');
      if (await this.backend.keyring.get()) throw new Error('El cifrado ya está activado en esta cuenta (quizá desde otro dispositivo). Desbloquéalo con tu frase.');
      this.engine.stop();
      const { keyring, key, recoveryCode } = await createKeyring(passphrase);
      await this.backend.keyring.create(keyring); // desde aquí el servidor rechaza datos en claro
      this.store.localKey.set(serializeKey(key));
      // Descarga completa (puede quedar algo en claro subido justo antes) y resubida cifrada.
      this.layer.allowPlain = true;
      try {
        this.store.resetCursor();
        await this.#syncOrThrow('No se pudo descargar todo antes de cifrar');
        this.store.markAllPending();
        await this.#syncOrThrow('No se pudo subir la versión cifrada');
      } finally {
        this.layer.allowPlain = false;
      }
      // Comprobación: una descarga completa ya no debe contener nada en claro.
      this.store.resetCursor();
      await this.#syncOrThrow('Quedan datos sin cifrar en el servidor');
      return recoveryCode;
    });
  }

  /** Desbloquea este dispositivo con la frase, o con el código (y entonces exige frase nueva). */
  unlock({ passphrase, recoveryCode, newPassphrase }) {
    return this.#run('Desbloqueando…', async () => {
      const keyring = await this.backend.keyring.get();
      if (!keyring) throw new Error('El cifrado no está activado en esta cuenta.');
      let key;
      if (recoveryCode) {
        checkPassphrase(newPassphrase);
        key = await unlockWithRecovery(keyring, recoveryCode);
        await this.backend.keyring.update(await rewrapPassphrase(key, newPassphrase));
      } else {
        key = await unlockWithPassphrase(keyring, passphrase);
      }
      this.store.localKey.set(serializeKey(key));
      this.layer.key = key;
      // La clave es correcta: si luego algún elemento no se puede descifrar o no
      // hay conexión, se informa en el estado de sincronización, no aquí.
      if (!this.engine.active) await this.engine.start(); else await this.engine.flush();
      if (this.engine.state === 'locked') throw new Error(this.engine.error);
    });
  }

  changePassphrase(current, next) {
    checkPassphrase(next);
    return this.#run('Cambiando la frase…', async () => {
      const keyring = await this.backend.keyring.get();
      const key = await unlockWithPassphrase(keyring, current);
      await this.backend.keyring.update(await rewrapPassphrase(key, next));
    });
  }

  /** Genera un código de recuperación nuevo; el anterior deja de servir. */
  newRecoveryCode(passphrase) {
    return this.#run('Generando código…', async () => {
      const keyring = await this.backend.keyring.get();
      const key = await unlockWithPassphrase(keyring, passphrase);
      const { recoveryCode, patch } = await rewrapRecovery(key);
      await this.backend.keyring.update(patch);
      return recoveryCode;
    });
  }

  /** Desactiva el cifrado: descarga y descifra todo, y lo vuelve a subir sin cifrar. */
  disable(passphrase) {
    return this.#run('Desactivando el cifrado…', async () => {
      const keyring = await this.backend.keyring.get();
      if (!keyring) throw new Error('El cifrado no está activado.');
      const key = await unlockWithPassphrase(keyring, passphrase);
      this.store.localKey.set(serializeKey(key));
      this.layer.key = key;
      this.store.resetCursor();
      await this.#syncOrThrow('No se pudo descargar todo antes de descifrar');
      this.engine.stop();
      await this.backend.keyring.remove(); // desde aquí el servidor rechaza datos cifrados
      this.store.localKey.clear();
      this.layer.key = null;
      this.store.markAllPending();
      await this.#syncOrThrow('No se pudo subir la versión sin cifrar');
      this.store.resetCursor();
      await this.#syncOrThrow('Quedan datos cifrados en el servidor');
    });
  }

  /**
   * Sin frase ni código: borra del servidor los datos cifrados y el anillo de
   * claves, y vuelve a subir (sin cifrar) lo que hay en ESTE dispositivo.
   */
  resetWithLocalData() {
    return this.#run('Restableciendo…', async () => {
      this.engine.stop();
      await this.backend.data.deleteAll();
      await this.backend.keyring.remove();
      this.store.localKey.clear();
      this.layer.key = null;
      this.store.markAllPending();
      this.store.resetCursor();
      await this.#syncOrThrow('No se pudieron subir los datos de este dispositivo');
    });
  }
}
