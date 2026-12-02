/**
 * Stockage PostgreSQL (facultatif : variable DATABASE_URL).
 *
 *  - app_journal : chaque action validée, dans l'ordre (une ligne par action : écriture légère)
 *  - app_state   : état complet de l'application, écrit périodiquement ; les actions qu'il contient
 *                  sont alors retirées du journal (dans la même transaction)
 *
 * L'état complet n'est donc jamais réécrit à chaque action (il pèse plusieurs dizaines de Mo après
 * quelques mois) : le journal suffit à ne rien perdre entre deux instantanés.
 */
import pg from 'pg';

export interface PgLatest {
  /** Instantané JSON (même format que server-data/state.json), ou null */
  snapshot: string | null;
  snapshotSeq: number;
  /** Actions postérieures à l'instantané (lignes JSON du journal, dans l'ordre) */
  journal: string[];
  /** Dernière action connue de la base */
  lastSeq: number;
}

export interface PgStorage {
  loadLatest(): Promise<PgLatest>;
  appendAction(seq: number, line: string): void;
  saveSnapshot(seq: number, body: string): void;
  /** Attend que toutes les écritures en file soient terminées */
  flush(): Promise<void>;
  close(): Promise<void>;
  stats(): { pending: number; errors: number; lastError: string | null };
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS app_state (
     id smallint PRIMARY KEY CHECK (id = 1),
     payload jsonb NOT NULL,
     seq bigint NOT NULL,
     updated_at timestamptz NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS app_journal (
     seq bigint PRIMARY KEY,
     action jsonb NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now()
   )`,
];

export async function openPgStorage(connectionString: string): Promise<PgStorage> {
  const pool = new pg.Pool({ connectionString, max: 3, connectionTimeoutMillis: 10_000 });
  for (const sql of SCHEMA) await pool.query(sql);

  // Les écritures passent par une file : l'ordre des actions est garanti, une erreur n'arrête pas les suivantes
  let chain: Promise<void> = Promise.resolve();
  let pending = 0;
  let errors = 0;
  let lastError: string | null = null;
  const enqueue = (label: string, job: () => Promise<unknown>) => {
    pending++;
    chain = chain
      .then(job)
      .then(() => undefined)
      .catch((e: Error) => {
        errors++;
        lastError = `${label} : ${e.message}`;
        console.error(`PostgreSQL – ${label} impossible :`, e.message);
      })
      .finally(() => {
        pending--;
      });
  };

  return {
    async loadLatest() {
      // ::text : l'instantané est relu tel quel (pas de reconstruction d'un objet de plusieurs dizaines de Mo)
      const state = await pool.query<{ payload: string; seq: string }>('SELECT payload::text AS payload, seq FROM app_state WHERE id = 1');
      const snapshotSeq = state.rows[0] ? Number(state.rows[0].seq) : 0;
      const journal = await pool.query<{ seq: string; action: string }>('SELECT seq, action::text AS action FROM app_journal WHERE seq > $1 ORDER BY seq', [snapshotSeq]);
      const lastSeq = journal.rows.length ? Number(journal.rows[journal.rows.length - 1].seq) : snapshotSeq;
      return { snapshot: state.rows[0]?.payload ?? null, snapshotSeq, journal: journal.rows.map((r) => r.action), lastSeq };
    },

    appendAction(seq, line) {
      enqueue('journal', () => pool.query('INSERT INTO app_journal (seq, action) VALUES ($1, $2::jsonb) ON CONFLICT (seq) DO NOTHING', [seq, line]));
    },

    saveSnapshot(seq, body) {
      enqueue('instantané', async () => {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query(
            `INSERT INTO app_state (id, payload, seq, updated_at) VALUES (1, $1::jsonb, $2, now())
             ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, seq = EXCLUDED.seq, updated_at = now()`,
            [body, seq],
          );
          await client.query('DELETE FROM app_journal WHERE seq <= $1', [seq]);
          await client.query('COMMIT');
        } catch (e) {
          await client.query('ROLLBACK').catch(() => undefined);
          throw e;
        } finally {
          client.release();
        }
      });
    },

    flush: () => chain,
    close: async () => {
      await chain;
      await pool.end();
    },
    stats: () => ({ pending, errors, lastError }),
  };
}
