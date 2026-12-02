/**
 * Appareils associés au serveur.
 *
 * Une tablette n'accède aux données qu'après association : le gérant affiche un code à 6 chiffres
 * (valable 10 minutes, une seule fois) sur un appareil déjà associé, la tablette le saisit et reçoit
 * une clé qui lui est propre. Le serveur ne garde que l'empreinte des clés (devices.json) ;
 * une tablette perdue se retire depuis Réglages › Appareils.
 *
 * Le PC du serveur lui-même (127.0.0.1) est toujours autorisé : c'est là que se fait la première association.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

export interface PairedDevice {
  id: string;
  name: string;
  tokenHash: string;
  pairedAt: number;
  pairedBy?: string;
  lastSeen?: number;
  lastIp?: string;
}

const CODE_TTL = 10 * 60_000;
const MAX_FAILURES = 5;
const BLOCK_MS = 60_000;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function createDeviceRegistry(dataDir: string) {
  const file = path.join(dataDir, 'devices.json');
  let devices: PairedDevice[] = [];
  try {
    devices = (JSON.parse(fs.readFileSync(file, 'utf8')) as { devices: PairedDevice[] }).devices ?? [];
  } catch {
    /* aucun appareil associé */
  }
  const codes = new Map<string, { expires: number; by?: string }>();
  const failures = new Map<string, { n: number; until: number }>();
  let saveTimer: NodeJS.Timeout | undefined;

  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    fs.writeFileSync(`${file}.tmp`, JSON.stringify({ devices }, null, 2));
    fs.renameSync(`${file}.tmp`, file);
  };

  return {
    get count() {
      return devices.length;
    },

    /** Nouveau code d'association (6 chiffres, 10 min par défaut, usage unique) */
    issueCode(by?: string, ttl = CODE_TTL) {
      const now = Date.now();
      for (const [c, v] of codes) if (v.expires < now) codes.delete(c);
      let code: string;
      do code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      while (codes.has(code));
      const expires = now + ttl;
      codes.set(code, { expires, by });
      return { code, expires };
    },

    /** Échange un code contre une clé ; trop d'erreurs depuis une même adresse bloquent une minute */
    pair(code: string, deviceId: string, name: string, ip: string): { token: string } | { error: string } {
      const now = Date.now();
      const f = failures.get(ip);
      if (f && f.until > now) return { error: 'Trop d’essais : réessayez dans une minute.' };
      const entry = codes.get(String(code).trim());
      if (!entry || entry.expires < now || !/^[\w-]{4,64}$/.test(deviceId)) {
        const n = (f?.n ?? 0) + 1;
        failures.set(ip, { n, until: n >= MAX_FAILURES ? now + BLOCK_MS : 0 });
        return { error: 'Code d’association incorrect ou expiré.' };
      }
      codes.delete(String(code).trim());
      failures.delete(ip);
      const token = randomBytes(32).toString('base64url');
      devices = devices.filter((d) => d.id !== deviceId);
      devices.push({ id: deviceId, name: String(name || 'Tablette').slice(0, 40), tokenHash: sha256(token), pairedAt: now, pairedBy: entry.by, lastIp: ip });
      save();
      return { token };
    },

    /** Appareil correspondant à une clé (et à l'identifiant annoncé, s'il est donné) */
    verify(token: unknown, deviceId?: string): PairedDevice | null {
      if (typeof token !== 'string' || token.length < 20) return null;
      const h = Buffer.from(sha256(token));
      const d = devices.find((x) => timingSafeEqual(Buffer.from(x.tokenHash), h));
      if (!d || (deviceId && d.id !== deviceId)) return null;
      return d;
    },

    /** Dernière connexion (enregistrée au plus toutes les minutes) */
    touch(d: PairedDevice, ip: string) {
      const now = Date.now();
      if (d.lastSeen && now - d.lastSeen < 60_000 && d.lastIp === ip) return;
      d.lastSeen = now;
      d.lastIp = ip;
      if (!saveTimer) saveTimer = setTimeout(save, 5_000);
    },

    list: () => devices.map(({ tokenHash: _hidden, ...d }) => d),

    revoke(id: string) {
      const before = devices.length;
      devices = devices.filter((d) => d.id !== id);
      if (devices.length !== before) save();
      return devices.length !== before;
    },

    flush() {
      if (saveTimer) save();
    },
  };
}

export type DeviceRegistry = ReturnType<typeof createDeviceRegistry>;
