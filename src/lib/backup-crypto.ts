/**
 * Chiffrement des sauvegardes externes (dossier synchronisé dans le nuage, clé USB…).
 *
 * WebCrypto, identique sur le serveur (Node) et dans l'application : le serveur chiffre, la tablette
 * déchiffre au moment de la restauration avec le mot de passe choisi par l'administrateur.
 * PBKDF2-SHA256 (dérivation du mot de passe) + AES-256-GCM (chiffrement authentifié : toute modification
 * ou mauvais mot de passe est détecté).
 */

export const BACKUP_FORMAT = 'da-coffee-backup';
export const BACKUP_ITERATIONS = 300_000;

export interface EncryptedBackup {
  format: typeof BACKUP_FORMAT;
  version: 1;
  encrypted: true;
  createdAt: string;
  kdf: { name: 'PBKDF2'; hash: 'SHA-256'; iterations: number; salt: string };
  cipher: { name: 'AES-GCM'; iv: string };
  /** Données chiffrées (base64), étiquette d'authentification comprise */
  data: string;
}

const subtle = () => globalThis.crypto.subtle;
/** Octets acceptés par WebCrypto */
type Bytes = Uint8Array<ArrayBuffer>;

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(b64: string): Bytes {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Clé AES de 256 bits dérivée du mot de passe (le serveur la garde ; le mot de passe n'est jamais stocké) */
export async function deriveBackupKey(password: string, salt: Bytes, iterations = BACKUP_ITERATIONS): Promise<Bytes> {
  const base = await subtle().importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, 256);
  return new Uint8Array(bits);
}

export async function encryptBackup(json: string, rawKey: Bytes, salt: Bytes, iterations = BACKUP_ITERATIONS): Promise<string> {
  const key = await subtle().importKey('raw', rawKey, 'AES-GCM', false, ['encrypt']);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(json)));
  const out: EncryptedBackup = {
    format: BACKUP_FORMAT,
    version: 1,
    encrypted: true,
    createdAt: new Date().toISOString(),
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: toBase64(salt) },
    cipher: { name: 'AES-GCM', iv: toBase64(iv) },
    data: toBase64(data),
  };
  return JSON.stringify(out);
}

/** Le fichier est-il une sauvegarde chiffrée ? (sinon : sauvegarde JSON ordinaire) */
export function isEncryptedBackup(text: string): boolean {
  return text.trimStart().startsWith('{"format":"da-coffee-backup"') || /"format"\s*:\s*"da-coffee-backup"[\s\S]*"encrypted"\s*:\s*true/.test(text.slice(0, 400));
}

/** Déchiffre une sauvegarde ; lève « Mot de passe incorrect » si le mot de passe ne correspond pas */
export async function decryptBackup(text: string, password: string): Promise<string> {
  const b = JSON.parse(text) as EncryptedBackup;
  if (b.format !== BACKUP_FORMAT || !b.encrypted) throw new Error('Ce fichier n’est pas une sauvegarde chiffrée');
  const raw = await deriveBackupKey(password, fromBase64(b.kdf.salt), b.kdf.iterations);
  const key = await subtle().importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  try {
    const plain = await subtle().decrypt({ name: 'AES-GCM', iv: fromBase64(b.cipher.iv) }, key, fromBase64(b.data));
    return new TextDecoder().decode(plain);
  } catch {
    throw new Error('Mot de passe incorrect ou fichier abîmé');
  }
}
