/**
 * Sauvegarde externe automatique : une copie complète des données hors du PC du serveur
 * (dossier OneDrive / Google Drive synchronisé, clé USB, NAS…).
 *
 * - après chaque clôture de journée (Z), puis toutes les N heures s'il y a eu de l'activité ;
 * - fichier vérifié par relecture, seuls les N derniers sont conservés ;
 * - même format que « Télécharger une sauvegarde » (Réglages › Sauvegarde) : il se restaure de la même façon ;
 * - chiffrement facultatif (AES-256-GCM) : le serveur garde la clé dérivée, jamais le mot de passe.
 * Configuration et dernier état : server-data/backup.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { BACKUP_ITERATIONS, deriveBackupKey, encryptBackup } from '../src/lib/backup-crypto';

export interface BackupConfig {
  dir: string;
  /** Nombre de fichiers conservés dans le dossier */
  keep: number;
  /** Sauvegarde automatique toutes les N heures d'activité (en plus de chaque Z) */
  intervalHours: number;
  encryption?: { salt: string; iterations: number; key: string };
}

interface BackupLog {
  lastSuccess?: { at: number; file: string; size: number; reason: string; seq: number };
  lastError?: { at: number; message: string; reason: string };
}

export interface BackupStatus extends BackupLog {
  configured: boolean;
  dir: string;
  keep: number;
  intervalHours: number;
  encrypted: boolean;
  running: boolean;
}

const FILE_RE = /^da-coffee-sauvegarde-\d{4}-\d{2}-\d{2}_\d{6}\.(json|dacbak)$/;
const pad = (n: number) => String(n).padStart(2, '0');

function stamp(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/** Le dossier existe (ou peut être créé) et accepte l'écriture ; renvoie l'espace libre si connu */
export function checkFolder(dir: string): { ok: true; path: string; freeBytes?: number } | { ok: false; error: string } {
  if (!dir.trim()) return { ok: false, error: 'Indiquez un dossier' };
  const full = path.resolve(dir.trim());
  try {
    fs.mkdirSync(full, { recursive: true });
    const probe = path.join(full, `.da-coffee-test-${process.pid}`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    let freeBytes: number | undefined;
    try {
      const st = fs.statfsSync(full);
      freeBytes = st.bavail * st.bsize;
    } catch {
      /* espace libre inconnu (partage réseau) */
    }
    return { ok: true, path: full, freeBytes };
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    const why = code === 'ENOENT' ? 'dossier ou lecteur introuvable (clé USB débranchée ?)' : code === 'EACCES' || code === 'EPERM' ? 'écriture refusée' : (e as Error).message;
    return { ok: false, error: `Dossier inutilisable : ${why}` };
  }
}

export function createExternalBackup(dataDir: string, options: { payload: () => string; seq: () => number; envDir?: string }) {
  const file = path.join(dataDir, 'backup.json');
  let config: BackupConfig = { dir: options.envDir ?? '', keep: 30, intervalHours: 6 };
  let log: BackupLog = {};
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as { config?: BackupConfig; log?: BackupLog };
    config = { ...config, ...saved.config };
    log = saved.log ?? {};
  } catch {
    /* pas encore configurée */
  }
  let running: Promise<unknown> | null = null;
  const persist = () => {
    fs.writeFileSync(`${file}.tmp`, JSON.stringify({ config, log }, null, 2));
    fs.renameSync(`${file}.tmp`, file);
  };

  async function write(): Promise<{ file: string; size: number }> {
    const folder = checkFolder(config.dir);
    if (!folder.ok) throw new Error(folder.error);
    const json = options.payload();
    const enc = config.encryption;
    const body = enc
      ? await encryptBackup(json, Uint8Array.from(Buffer.from(enc.key, 'hex')), Uint8Array.from(Buffer.from(enc.salt, 'base64')), enc.iterations)
      : json;
    const name = `da-coffee-sauvegarde-${stamp()}.${enc ? 'dacbak' : 'json'}`;
    const target = path.join(folder.path, name);
    fs.writeFileSync(`${target}.tmp`, body);
    fs.renameSync(`${target}.tmp`, target);
    // Relecture : le fichier écrit doit être identique (disque plein, clé arrachée…)
    const digest = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
    if (digest(fs.readFileSync(target)) !== digest(body)) throw new Error('le fichier relu ne correspond pas (support défectueux ?)');
    // Rotation : seuls les N plus récents sont gardés (et uniquement nos fichiers)
    const ours = fs.readdirSync(folder.path).filter((f) => FILE_RE.test(f)).sort();
    for (const old of ours.slice(0, Math.max(0, ours.length - config.keep))) fs.unlinkSync(path.join(folder.path, old));
    return { file: target, size: Buffer.byteLength(body) };
  }

  return {
    status(): BackupStatus {
      return {
        configured: !!config.dir,
        dir: config.dir,
        keep: config.keep,
        intervalHours: config.intervalHours,
        encrypted: !!config.encryption,
        running: running !== null,
        ...log,
      };
    },

    /** Lance une sauvegarde (une seule à la fois) */
    run(reason: string): Promise<{ ok: true; file: string; size: number } | { ok: false; error: string }> {
      if (!config.dir) return Promise.resolve({ ok: false, error: 'Aucun dossier de sauvegarde externe' });
      if (running) return running as Promise<{ ok: false; error: string }>;
      const job = write()
        .then((r) => {
          log = { ...log, lastSuccess: { at: Date.now(), file: r.file, size: r.size, reason, seq: options.seq() } };
          persist();
          return { ok: true as const, ...r };
        })
        .catch((e: Error) => {
          log = { ...log, lastError: { at: Date.now(), message: e.message, reason } };
          persist();
          return { ok: false as const, error: e.message };
        })
        .finally(() => {
          running = null;
        });
      running = job;
      return job;
    },

    /** À appeler régulièrement : sauvegarde si l'intervalle est écoulé et qu'il y a eu de l'activité */
    due(): boolean {
      if (!config.dir || running) return false;
      const last = log.lastSuccess;
      if (!last) return true;
      return Date.now() - last.at >= config.intervalHours * 3_600_000 && options.seq() !== last.seq;
    },

    /** Nouveau réglage : le dossier est testé avant d'être retenu */
    async configure(input: { dir: string; keep?: number; intervalHours?: number; encrypt?: boolean; password?: string }) {
      const dir = input.dir.trim();
      if (dir) {
        const folder = checkFolder(dir);
        if (!folder.ok) throw new Error(folder.error);
      }
      let encryption = config.encryption;
      if (input.encrypt === false) encryption = undefined;
      if (input.encrypt && input.password) {
        if (input.password.length < 8) throw new Error('Mot de passe trop court (8 caractères au moins)');
        const salt = randomBytes(16);
        const key = await deriveBackupKey(input.password, Uint8Array.from(salt), BACKUP_ITERATIONS);
        encryption = { salt: salt.toString('base64'), iterations: BACKUP_ITERATIONS, key: Buffer.from(key).toString('hex') };
      }
      if (input.encrypt && !encryption) throw new Error('Choisissez un mot de passe de chiffrement');
      config = {
        dir,
        keep: Math.min(365, Math.max(1, Math.round(input.keep ?? config.keep))),
        intervalHours: Math.min(168, Math.max(1, Math.round(input.intervalHours ?? config.intervalHours))),
        encryption,
      };
      persist();
      return this.status();
    },
  };
}

export type ExternalBackup = ReturnType<typeof createExternalBackup>;
