/**
 * Serveur de synchronisation : démarré pour de vrai, piloté comme une tablette (WebSocket).
 * Avec TEST_DATABASE_URL (base PostgreSQL dédiée aux tests, vidée à chaque passage),
 * vérifie aussi la reprise depuis PostgreSQL quand les fichiers locaux sont perdus.
 *   npm test
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import WebSocket from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEST_DB = process.env.TEST_DATABASE_URL;
const servers = new Set<ChildProcess>();

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });

async function startServer(dataDir: string, env: Record<string, string> = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir, DATABASE_URL: '', ML_URL: 'http://127.0.0.1:1', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout!.on('data', (b) => (output += b));
  child.stderr!.on('data', (b) => (output += b));
  servers.add(child);
  child.on('exit', () => servers.delete(child));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) throw new Error(`Le serveur s'est arrêté :\n${output}`);
    try {
      if ((await fetch(`${base}/healthz`)).ok) return { child, base, port, output: () => output };
    } catch {
      /* démarrage en cours */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Le serveur ne répond pas :\n${output}`);
}

const kill = (child: ChildProcess) =>
  new Promise<void>((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill('SIGKILL'); // arrêt brutal (coupure de courant)
  });

/** Une « tablette » : se présente, attend l'état, envoie des actions et attend leur confirmation */
async function tablet(port: number, deviceId = `test-${Math.random().toString(36).slice(2)}`) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/sync`);
  const inbox: Record<string, unknown>[] = [];
  const waiters: ((m: Record<string, unknown>) => boolean)[] = [];
  ws.on('message', (buf) => {
    const m = JSON.parse(String(buf));
    inbox.push(m);
    for (let i = waiters.length - 1; i >= 0; i--) if (waiters[i](m)) waiters.splice(i, 1);
  });
  await new Promise((r) => ws.once('open', r));
  const next = (pred: (m: Record<string, unknown>) => boolean) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const found = inbox.find(pred);
      if (found) return resolve(found);
      const t = setTimeout(() => reject(new Error('pas de réponse du serveur')), 10_000);
      waiters.push((m) => (pred(m) ? (clearTimeout(t), resolve(m), true) : false));
    });
  ws.send(JSON.stringify({ type: 'hello', deviceId, name: 'Test', terminal: 'T1' }));
  const snapshot = await next((m) => m.type === 'snapshot');
  let clientSeq = Number(snapshot.ack ?? 0);
  return {
    snapshot,
    async action(name: string, args: unknown[], userId = 'u-admin') {
      clientSeq++;
      const mine = clientSeq;
      ws.send(JSON.stringify({ type: 'action', clientSeq: mine, name, args, ctx: { now: Date.now(), ids: [], userId, terminal: 'T1' } }));
      return next((m) => m.type === 'applied' && m.deviceId === deviceId && m.clientSeq === mine);
    },
    close: () => ws.close(),
  };
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dacoffee-test-'));
const supplierNames = (snap: Record<string, unknown>) => (snap.data as { suppliers: { name: string }[] }).suppliers.map((s) => s.name);

after(async () => {
  for (const s of servers) await kill(s);
});

describe('serveur', () => {
  it('répond à /healthz et /metrics, et résiste à une URL mal formée', async () => {
    const { base, child } = await startServer(tmp());
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
    assert.match(await (await fetch(`${base}/metrics`)).text(), /da_coffee_server_uptime_seconds/);
    assert.equal((await fetch(`${base}/%`)).status, 400);
    assert.equal((await fetch(`${base}/healthz`)).status, 200, 'le serveur doit rester en ligne');
    assert.equal((await fetch(`${base}/api/ml/inconnu`)).status, 404);
    await kill(child);
  });

  it('diffuse les actions et ne perd rien après un arrêt brutal', async () => {
    const dir = tmp();
    const first = await startServer(dir);
    const t = await tablet(first.port);
    const applied = await t.action('upsertSupplier', [{ id: 'sup-test', name: 'Fournisseur test', leadDays: 2 }]);
    assert.equal(applied.error, undefined);
    t.close();
    await kill(first.child); // avant même l'instantané périodique
    const second = await startServer(dir);
    const t2 = await tablet(second.port);
    assert.ok(supplierNames(t2.snapshot).includes('Fournisseur test'));
    t2.close();
    await kill(second.child);
  });
});

describe('PostgreSQL', { skip: !TEST_DB && 'TEST_DATABASE_URL non défini' }, () => {
  it('reprend tout depuis PostgreSQL quand le dossier de données est perdu', async () => {
    const admin = new pg.Client({ connectionString: TEST_DB });
    await admin.connect();
    await admin.query('DROP TABLE IF EXISTS app_state, app_journal');
    const env = { DATABASE_URL: TEST_DB!, PG_SNAPSHOT_MINUTES: '30' };

    const first = await startServer(tmp(), env);
    const t = await tablet(first.port);
    for (let i = 1; i <= 3; i++) await t.action('upsertSupplier', [{ id: `sup-pg-${i}`, name: `Fournisseur PG ${i}` }]);
    t.close();
    // Les actions sont dans le journal PostgreSQL (l'état complet n'est réécrit que périodiquement)
    for (let i = 0; i < 40; i++) {
      const { rows } = await admin.query('SELECT count(*)::int AS n FROM app_journal');
      if (rows[0].n >= 3) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const journal = await admin.query('SELECT count(*)::int AS n FROM app_journal');
    assert.ok(journal.rows[0].n >= 3, 'chaque action doit être journalisée');
    await kill(first.child);

    // Nouveau poste / disque remplacé : dossier vide, même base
    const second = await startServer(tmp(), env);
    const t2 = await tablet(second.port);
    const names = supplierNames(t2.snapshot);
    for (let i = 1; i <= 3; i++) assert.ok(names.includes(`Fournisseur PG ${i}`), `Fournisseur PG ${i} manquant`);
    assert.match(second.output(), /Reprise depuis PostgreSQL/);
    t2.close();
    await kill(second.child);
    const state = await admin.query('SELECT seq FROM app_state WHERE id = 1');
    assert.ok(Number(state.rows[0].seq) >= 3, 'l’état complet est réécrit au démarrage');
    await admin.end();
  });
});
