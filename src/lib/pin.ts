/**
 * Codes PIN : jamais stockés ni transmis en clair.
 *
 * Empreinte PBKDF2-HMAC-SHA256 (sel propre à chaque employé), calculée de façon synchrone et identique
 * sur la tablette, le serveur et dans le rejeu des actions (la tablette vérifie le PIN même hors connexion).
 * Un PIN à 4 chiffres reste devinable par qui possède l'empreinte : l'empreinte empêche de le lire
 * (données, sauvegardes, exports), et l'association des tablettes empêche les données de sortir.
 */

const ITERATIONS = 20_000;
const PREFIX = 'pbkdf2-sha256';

// ---------------------------------------------------------------------------- SHA-256 (FIPS 180-4)
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const IV = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

/** Traite un bloc de 64 octets (w[0..15] remplis) et met à jour l'état h */
function compress(h: Uint32Array, w: Uint32Array) {
  for (let i = 16; i < 64; i++) {
    const x = w[i - 15];
    const y = w[i - 2];
    const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
    const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
    w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
  }
  let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], k = h[7];
  for (let i = 0; i < 64; i++) {
    const t1 = (k + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
    const t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    k = g;
    g = f;
    f = e;
    e = (d + t1) | 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) | 0;
  }
  h[0] += a;
  h[1] += b;
  h[2] += c;
  h[3] += d;
  h[4] += e;
  h[5] += f;
  h[6] += g;
  h[7] += k;
}

/** SHA-256 de `data`, en reprenant un état déjà nourri de `prefix` octets (blocs HMAC précalculés) */
function digest(state: Uint32Array, data: Uint8Array, prefix: number): Uint32Array {
  const h = state.slice();
  const w = new Uint32Array(64);
  const total = prefix + data.length;
  const padded = new Uint8Array(Math.ceil((data.length + 9) / 64) * 64);
  padded.set(data);
  padded[data.length] = 0x80;
  const bits = total * 8;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bits / 2 ** 32));
  view.setUint32(padded.length - 4, bits >>> 0);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    compress(h, w);
  }
  return h;
}

const bytes = (s: string) => new TextEncoder().encode(s);
const wordsToBytes = (h: Uint32Array) => {
  const out = new Uint8Array(32);
  const view = new DataView(out.buffer);
  h.forEach((v, i) => view.setUint32(i * 4, v));
  return out;
};

/** PBKDF2-HMAC-SHA256, 32 octets (RFC 8018) ; les deux blocs HMAC sont précalculés une fois */
export function pbkdf2(password: string, salt: string, iterations: number): string {
  let key = bytes(password);
  if (key.length > 64) key = wordsToBytes(digest(Uint32Array.from(IV), key, 0));
  const pad = (byte: number) => {
    const block = new Uint8Array(64).fill(byte);
    key.forEach((v, i) => (block[i] ^= v));
    return block;
  };
  // États après le bloc « clé xor ipad » et « clé xor opad »
  const after = (block: Uint8Array) => {
    const h = Uint32Array.from(IV);
    const w = new Uint32Array(64);
    const view = new DataView(block.buffer);
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(i * 4);
    compress(h, w);
    return h;
  };
  const inner = after(pad(0x36));
  const outer = after(pad(0x5c));

  const s = bytes(salt);
  const first = new Uint8Array(s.length + 4);
  first.set(s);
  first[s.length + 3] = 1; // INT(1) : un seul bloc de 32 octets suffit
  let u = digest(outer, wordsToBytes(digest(inner, first, 64)), 64);
  const t = u.slice();

  // Itérations suivantes : message de 32 octets, une compression interne + une externe par HMAC
  const w = new Uint32Array(64);
  const h = new Uint32Array(8);
  const block32 = (state: Uint32Array, msg: Uint32Array) => {
    w.set(msg);
    w[8] = 0x80000000;
    w.fill(0, 9, 15);
    w[15] = (64 + 32) * 8; // longueur totale en bits : bloc de clé + 32 octets
    h.set(state);
    compress(h, w);
  };
  for (let j = 1; j < iterations; j++) {
    block32(inner, u);
    block32(outer, h);
    u = h.slice();
    for (let i = 0; i < 8; i++) t[i] ^= u[i];
  }
  return Array.from(wordsToBytes(t), (b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------------------- Codes PIN
const saltFor = (userId: string) => `da-coffee:${userId}`;

/** Empreinte enregistrée pour un employé (format : pbkdf2-sha256$<itérations>$<hex>) */
export function hashPin(userId: string, pin: string): string {
  return `${PREFIX}$${ITERATIONS}$${pbkdf2(pin, saltFor(userId), ITERATIONS)}`;
}

/** Comparaison en temps constant (pas d'indice sur la position de la première différence) */
function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Le PIN saisi est-il celui de l'employé ? (accepte aussi les anciennes données non migrées) */
export function verifyPin(user: { id: string; pinHash?: string; pin?: string }, pin: string): boolean {
  if (user.pinHash) {
    const [prefix, iter, hex] = user.pinHash.split('$');
    if (prefix !== PREFIX || !hex) return false;
    return sameText(pbkdf2(pin, saltFor(user.id), Number(iter)), hex);
  }
  return user.pin !== undefined && sameText(user.pin, pin);
}

/** Comparaison d'empreintes (preuve de session envoyée au serveur) */
export const sameHash = sameText;
