// Cifrado de extremo a extremo con libsodium. Sin algoritmos propios: solo se
// combinan primitivas de alto nivel de libsodium.
//
//   Frase de cifrado ──Argon2id (crypto_pwhash)──▶ KEK₁ ┐
//   Código de recuperación ──BLAKE2b (generichash)──▶ KEK₂ ┤ protegen (XChaCha20-Poly1305)
//                                                          ▼
//                                     Clave de datos (DEK, 32 bytes aleatorios)
//                                                          │ XChaCha20-Poly1305
//                                                          ▼
//   Cada elemento: { enc: 1, v: 1, k: id de clave, n: nonce, c: texto cifrado }
//   con datos asociados "caudal-record-v1|<colección>|<id>": el servidor no puede
//   mover un elemento cifrado a otro identificador sin que el descifrado falle.
//
// El servidor solo guarda la DEK protegida (keyrings) y los sobres cifrados.

let sodium = null;

/** Las pruebas en Node inyectan su propia instancia. */
export function setSodium(s) { sodium = s; }

export async function ready() {
  if (!sodium) {
    const mod = await import('../vendor/libsodium-wrappers.mjs');
    sodium = mod.default;
  }
  await sodium.ready;
  return sodium;
}

const B64 = () => sodium.base64_variants.ORIGINAL;
const b64 = (u8) => sodium.to_base64(u8, B64());
const unb64 = (s) => sodium.from_base64(s, B64());
const utf8 = (s) => sodium.from_string(s);

// Argon2id: 3 pasadas, 64 MiB (por encima del mínimo recomendado por OWASP).
const KDF_DEFAULT = { ops: 3, mem: 64 * 1024 * 1024 };

export class WrongSecretError extends Error {
  constructor(msg = 'La frase o el código no son correctos.') { super(msg); this.code = 'WRONG_SECRET'; }
}

// ---------- código de recuperación ----------
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 símbolos, sin 0/O ni 1/I

function encodeCode(bytes) {
  let bits = 0, value = 0, out = '';
  for (const b of bytes) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out.match(/.{1,4}/g).join('-');
}

function decodeCode(code) {
  const clean = String(code).toUpperCase().replace(/[\s-]/g, '');
  let bits = 0, value = 0; const out = [];
  for (const ch of clean) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) throw new WrongSecretError('El código de recuperación tiene caracteres no válidos.');
    value = (value << 5) | v; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  if (out.length !== 20) throw new WrongSecretError('El código de recuperación debe tener 32 caracteres.');
  return new Uint8Array(out);
}

// ---------- claves ----------
function kekFromPassphrase(passphrase, kdf) {
  // Un servidor malicioso no puede rebajar el coste de Argon2 para facilitar ataques.
  if (kdf?.alg !== 'argon2id13' || !(kdf.ops >= KDF_DEFAULT.ops) || !(kdf.mem >= KDF_DEFAULT.mem) || kdf.mem > 1024 ** 3 || kdf.ops > 20) {
    throw new WrongSecretError('El anillo de claves del servidor tiene parámetros no válidos.');
  }
  return sodium.crypto_pwhash(32, utf8(String(passphrase).normalize('NFKC')), unb64(kdf.salt), kdf.ops, kdf.mem, sodium.crypto_pwhash_ALG_ARGON2ID13);
}

function kekFromRecovery(codeBytes) {
  return sodium.crypto_generichash(32, codeBytes, utf8('caudal-recovery-kek-v1'));
}

function wrapKey(kek, dek, keyId, purpose) {
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const ct = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(dek, utf8(`caudal-keyring-v1|${keyId}|${purpose}`), null, nonce, kek);
  sodium.memzero(kek);
  return `${b64(nonce)}.${b64(ct)}`;
}

function unwrapKey(kek, wrapped, keyId, purpose) {
  try {
    const [n, c] = wrapped.split('.');
    return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, unb64(c), utf8(`caudal-keyring-v1|${keyId}|${purpose}`), unb64(n), kek);
  } catch {
    throw new WrongSecretError();
  } finally {
    sodium.memzero(kek);
  }
}

/** Crea el anillo de claves. Devuelve lo que se sube al servidor, la clave local y el código. */
export async function createKeyring(passphrase) {
  await ready();
  const dek = sodium.crypto_aead_xchacha20poly1305_ietf_keygen();
  const keyId = sodium.to_hex(sodium.randombytes_buf(12));
  const kdf = { alg: 'argon2id13', ...KDF_DEFAULT, salt: b64(sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES)) };
  const codeBytes = sodium.randombytes_buf(20); // 160 bits
  const keyring = {
    version: 1,
    key_id: keyId,
    kdf,
    wrapped_pass: wrapKey(kekFromPassphrase(passphrase, kdf), dek, keyId, 'pass'),
    wrapped_recovery: wrapKey(kekFromRecovery(codeBytes), dek, keyId, 'recovery'),
  };
  return { keyring, key: { keyId, dek }, recoveryCode: encodeCode(codeBytes) };
}

export async function unlockWithPassphrase(keyring, passphrase) {
  await ready();
  return { keyId: keyring.key_id, dek: unwrapKey(kekFromPassphrase(passphrase, keyring.kdf), keyring.wrapped_pass, keyring.key_id, 'pass') };
}

export async function unlockWithRecovery(keyring, code) {
  await ready();
  return { keyId: keyring.key_id, dek: unwrapKey(kekFromRecovery(decodeCode(code)), keyring.wrapped_recovery, keyring.key_id, 'recovery') };
}

/** Nueva frase: misma clave de datos, protegida con otra frase (sal nueva). */
export async function rewrapPassphrase(key, passphrase) {
  await ready();
  const kdf = { alg: 'argon2id13', ...KDF_DEFAULT, salt: b64(sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES)) };
  return { kdf, wrapped_pass: wrapKey(kekFromPassphrase(passphrase, kdf), key.dek, key.keyId, 'pass') };
}

/** Nuevo código de recuperación (el anterior deja de servir). */
export async function rewrapRecovery(key) {
  await ready();
  const codeBytes = sodium.randombytes_buf(20);
  return { recoveryCode: encodeCode(codeBytes), patch: { wrapped_recovery: wrapKey(kekFromRecovery(codeBytes), key.dek, key.keyId, 'recovery') } };
}

// ---------- elementos ----------
export const isEnvelope = (d) => !!d && typeof d === 'object' && d.enc === 1;

export function encryptData(key, collection, id, data) {
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const ct = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(utf8(JSON.stringify(data)), utf8(`caudal-record-v1|${collection}|${id}`), null, nonce, key.dek);
  return { enc: 1, v: 1, k: key.keyId, n: b64(nonce), c: b64(ct) };
}

export function decryptData(key, collection, id, env) {
  if (env.k !== key.keyId) throw new Error('cifrado con otra clave');
  const pt = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, unb64(env.c), utf8(`caudal-record-v1|${collection}|${id}`), unb64(env.n), key.dek);
  return JSON.parse(sodium.to_string(pt));
}

// ---------- guardar la clave en el dispositivo ----------
export const serializeKey = (key) => JSON.stringify({ keyId: key.keyId, dek: b64(key.dek) });
export async function deserializeKey(text) {
  await ready();
  const o = JSON.parse(text);
  return { keyId: o.keyId, dek: unb64(o.dek) };
}
