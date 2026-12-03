/**
 * Serveur de synchronisation : démarré pour de vrai, piloté comme une tablette (WebSocket).
 * Avec TEST_DATABASE_URL (base PostgreSQL dédiée aux tests, vidée à chaque passage),
 * vérifie aussi la reprise depuis PostgreSQL quand les fichiers locaux sont perdus.
 *   npm test
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import WebSocket from 'ws';
import { decryptBackup, isEncryptedBackup } from '../src/lib/backup-crypto';
import { encodeText, wrap } from '../server/ticket-doc';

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
async function tablet(port: number, deviceId = `test-${Math.random().toString(36).slice(2)}`, token?: string) {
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
  ws.send(JSON.stringify({ type: 'hello', deviceId, name: 'Test', terminal: 'T1', token }));
  const first = await next((m) => m.type === 'snapshot' || m.type === 'auth-required');
  if (first.type === 'auth-required') {
    ws.close();
    return { authRequired: true as const };
  }
  const snapshot = first;
  let clientSeq = Number(snapshot.ack ?? 0);
  return {
    authRequired: false as const,
    snapshot,
    async action(name: string, args: unknown[], userId = 'u-admin', ids: string[] = []) {
      clientSeq++;
      const mine = clientSeq;
      ws.send(JSON.stringify({ type: 'action', clientSeq: mine, name, args, ctx: { now: Date.now(), ids, userId, terminal: 'T1' } }));
      return next((m) => m.type === 'applied' && m.deviceId === deviceId && m.clientSeq === mine);
    },
    /** Prochain message reçu qui vérifie la condition (ex. une notification du serveur) */
    next,
    close: () => ws.close(),
  };
}

/** Tablette connectée (le PC du serveur, 127.0.0.1, est autorisé sans association) */
async function connected(port: number, deviceId?: string, token?: string) {
  const t = await tablet(port, deviceId, token);
  if (t.authRequired) throw new Error('association demandée');
  return t;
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
    // Mode hors ligne : un script disparu (ancienne version) est un 404, jamais la page enregistrée à sa place
    assert.equal((await fetch(`${base}/assets/ancienne-version.js`)).status, 404);
    await kill(child);
  });

  it('diffuse les actions et ne perd rien après un arrêt brutal', async () => {
    const dir = tmp();
    const first = await startServer(dir);
    const t = await connected(first.port);
    const applied = await t.action('upsertSupplier', [{ id: 'sup-test', name: 'Fournisseur test', leadDays: 2 }]);
    assert.equal(applied.error, undefined);
    t.close();
    await kill(first.child); // avant même l'instantané périodique
    const second = await startServer(dir);
    const t2 = await connected(second.port);
    assert.ok(supplierNames(t2.snapshot).includes('Fournisseur test'));
    t2.close();
    await kill(second.child);
  });

  /** Action A, état complet enregistré (A devient la copie précédente + son journal), action B, puis coupure */
  async function cutAfterTwoActions(dir: string) {
    const first = await startServer(dir);
    const t = await connected(first.port);
    await t.action('upsertSupplier', [{ id: 'sup-a', name: 'Fournisseur A', leadDays: 1 }]);
    for (let i = 0; i < 40 && !fs.existsSync(path.join(dir, 'journal.prev.ndjson')); i++) await new Promise((r) => setTimeout(r, 250));
    assert.ok(fs.existsSync(path.join(dir, 'state.prev.json')), 'la copie précédente est gardée');
    await t.action('upsertSupplier', [{ id: 'sup-b', name: 'Fournisseur B', leadDays: 1 }]);
    t.close();
    await kill(first.child);
    return t.snapshot.serverId;
  }
  const backupNames = (dir: string) => fs.readdirSync(path.join(dir, 'backups'));

  it('state.json abîmé par une coupure : repart seul de la copie précédente et du journal, sans rien perdre', async () => {
    const dir = tmp();
    const serverId = await cutAfterTwoActions(dir);
    const state = path.join(dir, 'state.json');
    const text = fs.readFileSync(state, 'utf8');
    fs.writeFileSync(state, text.slice(0, Math.floor(text.length / 2))); // écriture interrompue

    const second = await startServer(dir);
    const t2 = await connected(second.port);
    const names = supplierNames(t2.snapshot);
    assert.ok(names.includes('Fournisseur A') && names.includes('Fournisseur B'), 'aucune action perdue');
    assert.equal(t2.snapshot.serverId, serverId, 'rien de perdu : les tablettes continuent normalement');
    assert.match(second.output(), /Données récupérées/);
    assert.ok(backupNames(dir).some((f) => f.startsWith('abime-state-')), 'le fichier abîmé est mis de côté');
    t2.close();
    await kill(second.child);
  });

  it('toutes les copies récentes abîmées : repart de la sauvegarde du jour et prévient les tablettes', async () => {
    const dir = tmp();
    const serverId = await cutAfterTwoActions(dir);
    for (const f of ['state.json', 'state.prev.json']) fs.writeFileSync(path.join(dir, f), '{"app":"da-coffee-server","seq":');
    fs.writeFileSync(path.join(dir, 'journal.prev.ndjson'), ''); // l'action A est perdue, B ne peut plus être rejouée

    const second = await startServer(dir);
    const t2 = await connected(second.port);
    assert.ok(!supplierNames(t2.snapshot).includes('Fournisseur B'));
    assert.notEqual(t2.snapshot.serverId, serverId, 'nouvel identifiant : chaque tablette garde une copie de ses données');
    const notice = await t2.next((m) => m.type === 'notice');
    assert.match(String(notice.key), /^Données restaurées automatiquement/);
    assert.ok(backupNames(dir).some((f) => f.startsWith('abime-journal-')), 'les actions non reprises sont gardées');
    t2.close();
    await kill(second.child);
    // Redémarrage suivant : tout est de nouveau normal
    const third = await startServer(dir);
    const t3 = await connected(third.port);
    assert.equal(t3.snapshot.serverId, t2.snapshot.serverId);
    assert.doesNotMatch(third.output(), /Données (récupérées|restaurées)/);
    t3.close();
    await kill(third.child);
  });
});

describe('sécurité', () => {
  // TRUST_LOOPBACK=0 : le test se comporte comme une tablette du Wi-Fi (non associée)
  const post = (base: string, route: string, body: object, token?: string) =>
    fetch(`${base}${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });

  it('une tablette non associée ne reçoit rien ; associée, elle synchronise ; retirée, elle est coupée', async () => {
    const server = await startServer(tmp(), { TRUST_LOOPBACK: '0' });
    const firstCode = /Code pour la première : (\d{6})/.exec(server.output())?.[1];
    assert.ok(firstCode, 'le premier code d’association est affiché au démarrage');

    // Sans clé : ni données, ni API
    const stranger = await tablet(server.port, 'dev-inconnue');
    assert.equal(stranger.authRequired, true);
    assert.equal((await fetch(`${server.base}/api/ml/health`)).status, 401);
    assert.equal((await fetch(`${server.base}/api/devices`)).status, 401);
    const info = await (await fetch(`${server.base}/api/info`)).json();
    assert.deepEqual(Object.keys(info).sort(), ['app', 'paired', 'version'], '/api/info ne dévoile rien sans clé');

    // Association avec le code, puis synchro
    const paired = await (await post(server.base, '/api/pair', { code: firstCode, deviceId: 'dev-salle', name: 'Tablette salle' })).json();
    assert.ok(paired.token);
    assert.equal((await post(server.base, '/api/pair', { code: firstCode, deviceId: 'dev-autre', name: 'X' })).status, 400, 'code à usage unique');
    const t = await connected(server.port, 'dev-salle', paired.token);
    assert.notEqual((await fetch(`${server.base}/api/ml/health`, { headers: { Authorization: `Bearer ${paired.token}` } })).status, 401);
    const thief = await tablet(server.port, 'dev-voleuse', paired.token);
    assert.equal(thief.authRequired, true, 'une clé ne sert qu’à sa tablette');

    // Aucun PIN en clair dans les données envoyées aux tablettes
    const users = (t.snapshot.data as { users: Record<string, unknown>[] }).users;
    assert.ok(users.every((u) => !('pin' in u) && /^pbkdf2-sha256\$/.test(String(u.pinHash))));

    // Un responsable génère un code (preuve : son identifiant + l'empreinte de son PIN), puis retire la tablette
    const manager = users.find((u) => u.id === 'u-gerant')!;
    const proof = { userId: 'u-gerant', pinHash: manager.pinHash };
    assert.equal((await post(server.base, '/api/devices/code', { userId: 'u-gerant', pinHash: 'faux' }, paired.token)).status, 400);
    const code = await (await post(server.base, '/api/devices/code', proof, paired.token)).json();
    assert.match(code.code, /^\d{6}$/);
    const revoked = await post(server.base, '/api/devices/revoke', { ...proof, id: 'dev-salle' }, paired.token);
    assert.equal(revoked.status, 200);
    t.close();
    const again = await tablet(server.port, 'dev-salle', paired.token);
    assert.equal(again.authRequired, true, 'la tablette retirée ne peut plus se connecter');
    await kill(server.child);
  });

  it('bloque les essais de codes au hasard', async () => {
    const server = await startServer(tmp(), { TRUST_LOOPBACK: '0' });
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await post(server.base, '/api/pair', { code: '000000', deviceId: `dev-${i}`, name: 'X' })).status);
    assert.deepEqual(statuses.slice(0, 5), [400, 400, 400, 400, 400]);
    assert.equal(statuses[5], 429);
    await kill(server.child);
  });
});

describe('sauvegarde externe', () => {
  it('copie vérifiée et restaurable, rotation, chiffrement, dossier inutilisable refusé', async () => {
    const server = await startServer(tmp());
    const t = await connected(server.port);
    const users = (t.snapshot.data as { users: { id: string; pinHash: string }[] }).users;
    const proof = { userId: 'u-admin', pinHash: users.find((u) => u.id === 'u-admin')!.pinHash };
    const post = (route: string, body: object) =>
      fetch(`${server.base}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...proof, ...body }) });
    const dest = tmp();
    const ours = () => fs.readdirSync(dest).filter((f) => f.startsWith('da-coffee-sauvegarde-')).sort();
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

    // Réglage → premier fichier écrit aussitôt, au format « Restaurer un fichier »
    const configured = await (await post('/api/backup/config', { dir: dest, keep: 2, intervalHours: 6, encrypt: false })).json();
    assert.ok(configured.lastSuccess, 'premier essai réussi');
    const first = JSON.parse(fs.readFileSync(path.join(dest, ours()[0]), 'utf8'));
    assert.equal(first.app, 'da-coffee-gestion');
    assert.ok(first.data.orders && first.data.users.length > 0);
    assert.ok(first.data.users.every((u: Record<string, unknown>) => !('pin' in u)));

    // Rotation : seuls les 2 derniers restent
    for (let i = 0; i < 2; i++) {
      await wait(1100);
      assert.equal((await post('/api/backup/run', {})).status, 200);
    }
    assert.equal(ours().length, 2);

    // Chiffrement : illisible sans le mot de passe, identique une fois déchiffré
    await wait(1100);
    const enc = await (await post('/api/backup/config', { dir: dest, keep: 5, intervalHours: 6, encrypt: true, password: 'mot-de-passe-solide' })).json();
    assert.equal(enc.encrypted, true);
    const newest = ours().at(-1)!;
    assert.match(newest, /\.dacbak$/);
    const text = fs.readFileSync(path.join(dest, newest), 'utf8');
    assert.ok(isEncryptedBackup(text) && !text.includes('u-admin'), 'contenu illisible');
    const plain = JSON.parse(await decryptBackup(text, 'mot-de-passe-solide'));
    assert.equal(plain.app, 'da-coffee-gestion');
    await assert.rejects(decryptBackup(text, 'mauvais'), /Mot de passe incorrect/);

    // Dossier impossible (un fichier à la place d'un dossier) : refusé, réglage conservé
    const notAFolder = path.join(dest, newest, 'sous-dossier');
    const refused = await post('/api/backup/config', { dir: notAFolder, keep: 5, intervalHours: 6, encrypt: true });
    assert.equal(refused.status, 400);
    assert.match((await refused.json()).error, /Dossier inutilisable/);
    assert.match(await (await fetch(`${server.base}/metrics`)).text(), /da_coffee_backup_failing 0/);
    t.close();
    await kill(server.child);
  });
});

/** Fausse imprimante thermique réseau (port 9100) : garde chaque bon reçu */
async function fakePrinter() {
  const tickets: Buffer[] = [];
  const waiters: (() => void)[] = [];
  const server = net.createServer((socket) => {
    const parts: Buffer[] = [];
    socket.on('data', (b) => parts.push(b));
    socket.on('end', () => {
      tickets.push(Buffer.concat(parts));
      waiters.splice(0).forEach((w) => w());
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    port: (server.address() as net.AddressInfo).port,
    tickets,
    /** Attend le n-ième bon */
    async waitFor(n: number) {
      const limit = Date.now() + 10_000;
      while (tickets.length < n) {
        if (Date.now() > limit) throw new Error(`bon non reçu (${tickets.length}/${n})`);
        await new Promise<void>((r) => {
          waiters.push(r);
          setTimeout(r, 200);
        });
      }
      return tickets[n - 1].toString('latin1');
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

describe('impression des bons de préparation', () => {
  it('envoi en préparation → bon imprimé au bon poste, sans aucune confirmation', async () => {
    const server = await startServer(tmp());
    const printer = await fakePrinter();
    const t = await connected(server.port);
    const data = t.snapshot.data as { users: { id: string; pinHash: string }[]; products: { id: string; name: string; station: string; available: boolean }[] };
    const proof = { userId: 'u-admin', pinHash: data.users.find((u) => u.id === 'u-admin')!.pinHash };
    const post = (route: string, body: object) =>
      fetch(`${server.base}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...proof, ...body }) });

    // Bar : imprimante réseau ; cuisine : aucune (le bon reste à l'écran du poste)
    const target = { kind: 'network', host: '127.0.0.1', port: printer.port, encoding: 'pc850' };
    const saved = await post('/api/print/config', { stations: { bar: target, cuisine: { kind: 'none' }, chicha: { kind: 'none' } } });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).config.stations.bar.kind, 'network');
    // Réservé à l'administrateur
    assert.equal((await post('/api/print/config', { userId: 'u-admin', pinHash: 'faux', stations: {} })).status, 400);

    // Bon de test
    assert.equal((await post('/api/print/test', { station: 'bar' })).status, 200);
    assert.match(await printer.waitFor(1), /Bon de test DA Coffee/);

    // Commande : une boisson (bar) et un plat (cuisine), puis envoi
    const drink = data.products.find((p) => p.station === 'bar' && p.available)!;
    const dish = data.products.find((p) => p.station === 'cuisine' && p.available)!;
    await t.action('createOrder', [{ type: 'emporter', customerName: 'Test' }], 'u-admin', ['o-print']);
    await t.action('addLine', ['o-print', drink, [], 2, 'sans sucre'], 'u-admin', ['l-drink']);
    await t.action('addLine', ['o-print', dish, [], 1, ''], 'u-admin', ['l-dish']);
    const sent = await t.action('sendOrder', ['o-print']);
    assert.equal(sent.error, undefined);

    const ticket = await printer.waitFor(2);
    assert.ok(ticket.startsWith('@'), 'commande ESC/POS de réinitialisation');
    assert.match(ticket, /BAR/);
    const printed = (text: string) => Buffer.from(encodeText(wrap(text, 24)[0], 'pc850')).toString('latin1');
    assert.ok(ticket.includes(printed(`2 x ${drink.name}`)), 'article du bar');
    assert.match(ticket, /sans sucre/);
    assert.ok(!ticket.includes(printed(`1 x ${dish.name}`)), 'le plat de cuisine ne sort pas au bar');
    assert.ok(ticket.endsWith('VB '), 'coupe du papier');

    // Réimpression depuis un écran : le bar réimprime, la cuisine est signalée sans imprimante
    const again = await (await post('/api/print/prep', { orderId: 'o-print', lineIds: ['l-drink', 'l-dish'], reprint: true })).json();
    assert.deepEqual(again, { unconfigured: ['cuisine'], failed: 0 });
    assert.match(await printer.waitFor(3), /RIMPRESSION/, 'accent PC850');

    // Imprimante éteinte : la caisse n'est pas bloquée, l'erreur est signalée à toutes les tablettes
    await printer.close();
    const down = await (await post('/api/print/prep', { orderId: 'o-print', lineIds: ['l-drink'] })).json();
    assert.equal(down.failed, 1);
    const alert = await t.next((m) => m.type === 'notice' && m.kind === 'error');
    assert.equal(alert.key, 'Impression impossible au poste {0} : {1}');
    t.close();
    await kill(server.child);
  });
});

describe('PostgreSQL', { skip: !TEST_DB && 'TEST_DATABASE_URL non défini' }, () => {
  it('reprend tout depuis PostgreSQL quand le dossier de données est perdu', async () => {
    const admin = new pg.Client({ connectionString: TEST_DB });
    await admin.connect();
    await admin.query('DROP TABLE IF EXISTS app_state, app_journal');
    const env = { DATABASE_URL: TEST_DB!, PG_SNAPSHOT_MINUTES: '30' };

    const first = await startServer(tmp(), env);
    const t = await connected(first.port);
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
    const t2 = await connected(second.port);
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

// ---------------------------------------------------------------------------- Prévisions activées depuis l'application
const PYTHON = ['python3', 'python'].find(
  (p) => spawnSync(p, ['-c', 'import sys, venv, ensurepip; assert sys.version_info >= (3, 11)'], { stdio: 'ignore' }).status === 0,
);

/** Faux service de prévisions (même lancement que le vrai : python -m uvicorn …), sans module à télécharger */
function fakeMlCode(dir: string) {
  const code = path.join(dir, 'ml');
  fs.mkdirSync(path.join(code, 'loungeflow_ml'), { recursive: true });
  fs.writeFileSync(path.join(code, 'requirements.txt'), '# rien à télécharger pour le test\n');
  fs.writeFileSync(path.join(code, 'loungeflow_ml', '__init__.py'), '');
  fs.writeFileSync(path.join(code, 'loungeflow_ml', 'api.py'), 'app = None\n');
  fs.writeFileSync(
    path.join(code, 'uvicorn.py'),
    [
      'import json, os, sys, threading',
      'from http.server import BaseHTTPRequestHandler, HTTPServer',
      "port = int(sys.argv[sys.argv.index('--port') + 1])",
      "open(os.path.join(os.getcwd(), 'port.txt'), 'w').write(str(port))",
      'class H(BaseHTTPRequestHandler):',
      '    def do_GET(self):',
      "        body = {'/health': {'status': 'ok'}, '/predictions': {'fake': True}}.get(self.path)",
      '        self.send_response(200 if body else 404)',
      "        self.send_header('Content-Type', 'application/json')",
      '        self.end_headers()',
      "        self.wfile.write(json.dumps(body or {}).encode())",
      '    def log_message(self, *a):',
      '        pass',
      'def watch():',
      '    sys.stdin.buffer.read()',
      '    os._exit(0)',
      "if os.environ.get('LOUNGEFLOW_WATCH_STDIN') == '1':",
      '    threading.Thread(target=watch, daemon=True).start()',
      "HTTPServer(('127.0.0.1', port), H).serve_forever()",
      '',
    ].join('\n'),
  );
  return code;
}

describe('prévisions activées depuis l’application', { skip: !PYTHON && 'Python 3.11+ (avec venv) absent' }, () => {
  it('« Activer » prépare Python et démarre le service, qui repart seul au redémarrage ; « Désactiver » l’arrête', { timeout: 300_000 }, async () => {
    const dir = tmp();
    const code = fakeMlCode(dir);
    const runtime = path.join(dir, 'runtime');
    const data = path.join(dir, 'data');
    const env = { ML_URL: '', ML_CODE_DIR: code, ML_RUNTIME_DIR: runtime, ML_PYTHON: PYTHON! };
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const alive = async (port: string) => {
      try {
        return (await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) })).ok;
      } catch {
        return false;
      }
    };
    const stopped = async (port: string) => {
      for (let i = 0; i < 40; i++) {
        if (!(await alive(port))) return true;
        await wait(250);
      }
      return false;
    };

    let server = await startServer(data, env);
    const status = async () => (await fetch(`${server.base}/api/ml/service`)).json();
    const until = async (state: string) => {
      for (let i = 0; i < 480; i++) {
        const s = await status();
        if (s.state === state) return s;
        if (s.state === 'error') throw new Error(`Activation en erreur : ${JSON.stringify(s)}\n${server.output()}`);
        await wait(500);
      }
      throw new Error(`Délai dépassé (${JSON.stringify(await status())})`);
    };

    // Rien ne démarre tant que le gérant n'a pas activé
    const before = await status();
    assert.deepEqual([before.state, before.enabled, before.installed], ['disabled', false, false]);
    assert.equal((await fetch(`${server.base}/api/ml/predictions`)).status, 503);

    const first = await (await fetch(`${server.base}/api/ml/service/enable`, { method: 'POST' })).json();
    assert.ok(['installing', 'starting', 'running'].includes(first.state), first.state);
    const running = await until('running');
    assert.deepEqual([running.enabled, running.installed], [true, true]);
    assert.deepEqual(await (await fetch(`${server.base}/api/ml/predictions`)).json(), { fake: true });
    const installedAt = JSON.parse(fs.readFileSync(path.join(runtime, 'install.json'), 'utf8')).at;
    const port1 = fs.readFileSync(path.join(code, 'port.txt'), 'utf8');

    // Arrêt brutal du serveur : le service s'arrête aussi (pas d'orphelin), puis repart seul, sans réinstallation
    await kill(server.child);
    assert.ok(await stopped(port1), 'le service doit s’arrêter avec le serveur');
    server = await startServer(data, env);
    await until('running');
    assert.deepEqual(await (await fetch(`${server.base}/api/ml/predictions`)).json(), { fake: true });
    assert.equal(JSON.parse(fs.readFileSync(path.join(runtime, 'install.json'), 'utf8')).at, installedAt, 'pas de réinstallation');

    // « Désactiver » : arrêté, et le choix est retenu
    const port2 = fs.readFileSync(path.join(code, 'port.txt'), 'utf8');
    const off = await (await fetch(`${server.base}/api/ml/service/disable`, { method: 'POST' })).json();
    assert.deepEqual([off.state, off.enabled, off.installed], ['disabled', false, true], 'désactivé, mais les modules restent installés');
    assert.ok(await stopped(port2), 'le service doit s’arrêter');
    assert.equal((await fetch(`${server.base}/api/ml/predictions`)).status, 503);
    await kill(server.child);
    server = await startServer(data, env);
    assert.equal((await status()).state, 'disabled');
    await kill(server.child);
  });
});
