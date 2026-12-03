/**
 * Données du serveur sur disque, à l'épreuve des coupures de courant.
 *
 * - Toute écriture est forcée sur le disque (fsync) avant d'être considérée comme faite : un fichier
 *   n'est jamais remplacé par une version à moitié écrite, et une action confirmée aux tablettes est sur le disque.
 * - L'état précédent et son journal restent à côté (state.prev.json, journal.prev.ndjson).
 * - Au démarrage, on repart de la copie valide qui mène le plus loin avec le journal : state.json,
 *   sinon la copie précédente, sinon la plus récente des sauvegardes du jour. Aucun technicien n'est nécessaire.
 *
 * Fichiers : state.json (état complet) + journal.ndjson (actions depuis cet état)
 *            state.prev.json + journal.prev.ndjson (état précédent et actions jusqu'à state.json)
 *            backups/state-AAAA-MM-JJ.json (une copie par jour, 30 jours)
 */
import fs from 'node:fs';
import path from 'node:path';

export interface Snapshot {
  serverId?: string;
  seq: number;
  acks?: Record<string, number>;
  savedAt?: string;
  data: Record<string, unknown>;
}

export interface JournalEntry {
  seq: number;
  [key: string]: unknown;
}

export interface DiskRead {
  /** État de départ (null : aucune donnée, première installation) */
  snapshot: Snapshot | null;
  /** Copie reprise : 'state.json', 'state.prev.json', 'backups/state-…json'… ('' sans état de départ) */
  source: string;
  /** Actions à rejouer sur l'état de départ, dans l'ordre et sans trou */
  entries: JournalEntry[];
  /** Dernière action reprise */
  reached: number;
  /** Dernière action connue sur le disque (au-delà de `reached`, des actions ne peuvent pas être reprises) */
  maxKnown: number;
  /** state.json présent mais illisible */
  stateDamaged: boolean;
  /** Les données ne viennent pas de state.json alors qu'il y en avait */
  recovered: boolean;
  /** Reprise depuis une sauvegarde du jour : les actions faites après elle peuvent manquer */
  fromBackup: boolean;
}

/** Écrit tout le fichier et attend qu'il soit sur le disque */
export function writeDurable(file: string, text: string) {
  const fd = fs.openSync(file, 'w');
  try {
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/** Rend durables les créations et renommages de fichiers (Linux) ; sous Windows (NTFS), un dossier ne s'ouvre pas ainsi */
function syncDir(dir: string) {
  if (process.platform === 'win32') return;
  try {
    const fd = fs.openSync(dir, 'r');
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    /* système de fichiers sans fsync de dossier */
  }
}

/** État complet lisible et cohérent, sinon null (fichier tronqué, vide, illisible) */
function parseSnapshot(file: string): Snapshot | null {
  try {
    const f = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<Snapshot> | null;
    if (!f || typeof f !== 'object' || !f.data || typeof f.data !== 'object' || !Array.isArray((f.data as { orders?: unknown }).orders)) return null;
    const seq = Number(f.seq ?? 0);
    if (!Number.isInteger(seq) || seq < 0) return null;
    return { ...f, seq, data: f.data } as Snapshot;
  } catch {
    return null;
  }
}

/** Lignes valides d'un journal (une ligne incomplète en fin de fichier = coupure pendant l'écriture) */
function readJournal(file: string): JournalEntry[] {
  if (!fs.existsSync(file)) return [];
  const out: JournalEntry[] = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const m = JSON.parse(line) as JournalEntry;
      if (Number.isInteger(m?.seq) && m.seq > 0) out.push(m);
    } catch {
      /* ligne incomplète */
    }
  }
  return out;
}

export function createDisk(dataDir: string, backupsDir: string, keepBackups = 30) {
  const STATE = path.join(dataDir, 'state.json');
  const TMP = `${STATE}.tmp`;
  const PREV = path.join(dataDir, 'state.prev.json');
  const JOURNAL = path.join(dataDir, 'journal.ndjson');
  const JOURNAL_PREV = path.join(dataDir, 'journal.prev.ndjson');
  fs.mkdirSync(backupsDir, { recursive: true });

  /** Copie complète du jour (la première de la journée), gardée `keepBackups` jours */
  function dailyBackup(body: string) {
    const day = new Date().toLocaleDateString('sv-SE'); // AAAA-MM-JJ
    const backup = path.join(backupsDir, `state-${day}.json`);
    if (fs.existsSync(backup)) return;
    writeDurable(backup, body);
    const files = fs.readdirSync(backupsDir).filter((f) => f.startsWith('state-')).sort();
    for (const f of files.slice(0, Math.max(0, files.length - keepBackups))) fs.unlinkSync(path.join(backupsDir, f));
  }

  return {
    /**
     * Enregistre l'état complet. L'ancien devient la copie précédente, et le journal des actions qu'il
     * ne contenait pas devient le journal précédent : à tout instant, une coupure laisse de quoi tout reprendre.
     * state.json n'est jamais absent, même un instant (le service de prévisions le lit).
     */
    save(body: string) {
      writeDurable(TMP, body);
      if (fs.existsSync(STATE)) {
        fs.rmSync(PREV, { force: true });
        try {
          fs.linkSync(STATE, PREV); // second nom pour l'ancien fichier, sans le recopier
        } catch {
          fs.copyFileSync(STATE, PREV); // système de fichiers sans liens (clé USB…)
        }
      }
      fs.renameSync(TMP, STATE);
      if (fs.existsSync(JOURNAL)) fs.renameSync(JOURNAL, JOURNAL_PREV);
      else fs.rmSync(JOURNAL_PREV, { force: true });
      syncDir(dataDir);
      dailyBackup(body);
    },

    /** Ajoute une action au journal ; elle est sur le disque au retour */
    append(line: string) {
      const created = !fs.existsSync(JOURNAL);
      const fd = fs.openSync(JOURNAL, 'a');
      try {
        fs.writeFileSync(fd, line);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      if (created) syncDir(dataDir);
    },

    /** Meilleur point de départ sur le disque (ne modifie rien) */
    read(): DiskRead {
      const bySeq = new Map<number, JournalEntry>();
      for (const m of [...readJournal(JOURNAL_PREV), ...readJournal(JOURNAL)]) if (!bySeq.has(m.seq)) bySeq.set(m.seq, m);
      let maxKnown = 0;
      for (const s of bySeq.keys()) maxKnown = Math.max(maxKnown, s);
      const reach = (from: number) => {
        let s = from;
        while (bySeq.has(s + 1)) s++;
        return s;
      };

      type Candidate = { source: string; snapshot: Snapshot; reached: number };
      const candidates: Candidate[] = [];
      const consider = (source: string, file: string) => {
        if (!fs.existsSync(file)) return;
        const snapshot = parseSnapshot(file);
        if (!snapshot) return;
        maxKnown = Math.max(maxKnown, snapshot.seq);
        candidates.push({ source, snapshot, reached: reach(snapshot.seq) });
      };

      const stateExists = fs.existsSync(STATE);
      consider('state.json', STATE);
      const stateDamaged = stateExists && candidates.length === 0;
      // Une copie temporaire n'existe qu'après une coupure pendant l'enregistrement
      consider('state.json.tmp', TMP);
      if (stateDamaged || !stateExists) consider('state.prev.json', PREV);
      if (candidates.length === 0 && fs.existsSync(backupsDir)) {
        const backups = fs
          .readdirSync(backupsDir)
          .filter((f) => f.startsWith('state-') && f.endsWith('.json'))
          .map((f) => ({ f, t: fs.statSync(path.join(backupsDir, f)).mtimeMs }))
          .sort((a, b) => b.t - a.t);
        for (const { f } of backups) consider(`backups/${f}`, path.join(backupsDir, f));
      }

      let best: Candidate | undefined;
      for (const c of candidates) if (!best || c.reached > best.reached) best = c;

      if (!best) {
        if (stateDamaged) throw new Error(`données illisibles (${STATE}) et aucune copie valide dans ${backupsDir}`);
        // Aucun état : première installation (ou journal seul, à rejouer depuis le début)
        const reached = reach(0);
        if (reached < maxKnown) throw new Error(`journal sans état de départ (${JOURNAL}) et aucune copie valide dans ${backupsDir}`);
        const entries = [...bySeq.values()].filter((m) => m.seq <= reached).sort((a, b) => a.seq - b.seq);
        return { snapshot: null, source: '', entries, reached, maxKnown, stateDamaged, recovered: entries.length > 0, fromBackup: false };
      }

      const entries: JournalEntry[] = [];
      for (let s = best.snapshot.seq + 1; s <= best.reached; s++) entries.push(bySeq.get(s)!);
      return {
        snapshot: best.snapshot,
        source: best.source,
        entries,
        reached: best.reached,
        maxKnown,
        stateDamaged,
        recovered: best.source !== 'state.json',
        fromBackup: best.source.startsWith('backups/'),
      };
    },

    /**
     * Après une reprise : met de côté dans backups/ ce qui ne peut pas être repris (state.json abîmé,
     * actions du journal sans suite), pour que ce ne soit jamais mélangé aux nouvelles actions. Renvoie les noms gardés.
     */
    quarantine(r: DiskRead) {
      const stamp = Date.now();
      const kept: string[] = [];
      if (r.stateDamaged && fs.existsSync(STATE)) {
        const name = `abime-state-${stamp}.json`;
        fs.renameSync(STATE, path.join(backupsDir, name));
        kept.push(name);
      }
      if (r.maxKnown > r.reached) {
        const text = [JOURNAL_PREV, JOURNAL].filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f, 'utf8')).join('');
        if (text.trim()) {
          const name = `abime-journal-${stamp}.ndjson`;
          writeDurable(path.join(backupsDir, name), text);
          kept.push(name);
        }
        fs.rmSync(JOURNAL, { force: true });
        fs.rmSync(JOURNAL_PREV, { force: true });
      }
      fs.rmSync(TMP, { force: true });
      syncDir(dataDir);
      return kept;
    },

    /**
     * Reprise depuis PostgreSQL : l'ancien state.json est gardé en copie. Sans état complet dans la base,
     * ses actions s'ajoutent au journal local (celles déjà présentes sont conservées).
     */
    replace(snapshot: string | null, journal: string[]) {
      if (fs.existsSync(STATE)) fs.copyFileSync(STATE, path.join(backupsDir, `state-avant-reprise-${Date.now()}.json`));
      const lines = new Map<number, string>();
      if (snapshot) {
        writeDurable(TMP, snapshot);
        fs.renameSync(TMP, STATE);
        fs.rmSync(PREV, { force: true });
        fs.rmSync(JOURNAL_PREV, { force: true });
      } else {
        for (const m of readJournal(JOURNAL)) lines.set(m.seq, JSON.stringify(m));
      }
      for (const line of journal) lines.set(Number((JSON.parse(line) as JournalEntry).seq), line);
      const sorted = [...lines.entries()].sort((a, b) => a[0] - b[0]).map(([, l]) => l);
      writeDurable(JOURNAL, sorted.length ? `${sorted.join('\n')}\n` : '');
      syncDir(dataDir);
    },
  };
}

export type Disk = ReturnType<typeof createDisk>;
