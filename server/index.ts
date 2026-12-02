/**
 * Serveur de synchronisation DA Coffee.
 *
 * - Sert l'application (dossier dist/) : les tablettes ouvrent simplement http://<ip-du-serveur>:3000
 * - Reçoit les actions des appareils par WebSocket (/sync), fixe leur ordre et les diffuse à tous
 * - Conserve les données sur disque : server-data/state.json + journal.ndjson + backups/ (30 jours)
 *
 * Lancement : npm start   (variables : PORT, HOST, DATA_DIR, TZ)
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import pg from 'pg';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { createAppState, migrateData, pickData, SYNCED_ACTIONS, type AppState, type SyncedAction } from '../src/store/core';
import { runInCtx, type ActionCtx } from '../src/store/ctx';
import type { CashSession, ZReport } from '../src/types';
import { createMailer } from './mail';
import { xReportMail, zReportMail } from './reportEmail';

if (!process.env.TZ) process.env.TZ = 'Africa/Tunis';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? '0.0.0.0';
const DIST = path.join(ROOT, 'dist');
const DATA_DIR = path.resolve(process.env.DATA_DIR ?? path.join(ROOT, 'server-data'));
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const JOURNAL = path.join(DATA_DIR, 'journal.ndjson');
const BACKUPS = path.join(DATA_DIR, 'backups');
const KEEP_BACKUPS = 30;
const DATABASE_URL = process.env.DATABASE_URL;
const db = DATABASE_URL ? new pg.Pool({ connectionString: DATABASE_URL }) : null;
let dbWrite = Promise.resolve();
const startedAt = Date.now();
let websocketConnectionsTotal = 0;
const syncActionsTotal = { success: 0, error: 0 };

fs.mkdirSync(BACKUPS, { recursive: true });
const mailer = createMailer(DATA_DIR);

// ---------------------------------------------------------------------------- État
const store: StoreApi<AppState> = createStore<AppState>()(createAppState);
const ACTIONS = new Set<string>(SYNCED_ACTIONS);
let serverId: string = randomUUID();
let seq = 0;
let acks: Record<string, number> = {};

interface Applied {
  type: 'applied';
  seq: number;
  deviceId: string;
  clientSeq: number;
  name: SyncedAction;
  args: unknown[];
  ctx: ActionCtx;
  error?: string;
}

function applyTo(a: { name: SyncedAction; args: unknown[]; ctx: ActionCtx }) {
  const fn = store.getState()[a.name] as (...x: unknown[]) => unknown;
  return runInCtx(a.ctx, () => fn(...a.args));
}

function load() {
  if (fs.existsSync(STATE_FILE)) {
    const f = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    serverId = f.serverId ?? serverId;
    seq = f.seq ?? 0;
    acks = f.acks ?? {};
    store.setState(f.data);
  }
  if (fs.existsSync(JOURNAL)) {
    let replayed = 0;
    for (const line of fs.readFileSync(JOURNAL, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const m = JSON.parse(line) as Applied;
        if (m.seq <= seq) continue;
        try {
          applyTo(m);
        } catch (e) {
          console.error('Rejeu journal :', m.name, e);
        }
        seq = m.seq;
        acks[m.deviceId] = Math.max(acks[m.deviceId] ?? 0, m.clientSeq);
        replayed++;
      } catch {
        /* ligne incomplète (coupure) */
      }
    }
    if (replayed) console.log(`↺ ${replayed} action(s) récupérée(s) depuis le journal`);
  }
  const before = store.getState().counters.schema ?? 1;
  store.setState(migrateData(pickData(store.getState())));
  if (before !== store.getState().counters.schema) console.log(`⇧ Données mises à niveau (format v${store.getState().counters.schema})`);
  writeSnapshot();
}

let snapshotTimer: NodeJS.Timeout | undefined;
let sinceSnapshot = 0;

function writeSnapshot() {
  clearTimeout(snapshotTimer);
  snapshotTimer = undefined;
  sinceSnapshot = 0;
  const body = JSON.stringify({ app: 'da-coffee-server', serverId, seq, acks, savedAt: new Date().toISOString(), data: pickData(store.getState()) });
  fs.writeFileSync(`${STATE_FILE}.tmp`, body);
  fs.renameSync(`${STATE_FILE}.tmp`, STATE_FILE);
  fs.writeFileSync(JOURNAL, '');
  if (db) {
    const saved = JSON.parse(body) as { data: unknown; seq: number; serverId: string; acks: Record<string, number>; savedAt: string };
    dbWrite = dbWrite.then(() => db.query(
      `INSERT INTO app_state (id, payload, seq, updated_at) VALUES (1, $1::jsonb, $2, now())
       ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, seq = EXCLUDED.seq, updated_at = now()`,
      [JSON.stringify(saved), saved.seq],
    )).catch((e: Error) => console.error('Sauvegarde PostgreSQL impossible :', e.message));
  }
  const day = new Date().toLocaleDateString('sv-SE'); // yyyy-mm-dd
  const backup = path.join(BACKUPS, `state-${day}.json`);
  if (!fs.existsSync(backup)) {
    fs.writeFileSync(backup, body);
    const files = fs.readdirSync(BACKUPS).filter((f) => f.startsWith('state-')).sort();
    for (const f of files.slice(0, Math.max(0, files.length - KEEP_BACKUPS))) fs.unlinkSync(path.join(BACKUPS, f));
  }
}

function scheduleSnapshot() {
  if (++sinceSnapshot >= 300) return writeSnapshot();
  if (!snapshotTimer) snapshotTimer = setTimeout(writeSnapshot, 3000);
}

// ---------------------------------------------------------------------------- Appareils
interface Client {
  ws: WebSocket;
  ip: string;
  alive: boolean;
  ready: boolean;
  deviceId: string;
  name: string;
  terminal: string;
  since: number;
}
const clients = new Set<Client>();

const send = (c: Client, msg: unknown) => c.ws.readyState === c.ws.OPEN && c.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));

function deviceList() {
  // Un appareil qui recharge la page peut avoir brièvement deux connexions : on garde la plus récente
  const byDevice = new Map<string, Client>();
  for (const c of clients) if (c.ready && (byDevice.get(c.deviceId)?.since ?? 0) <= c.since) byDevice.set(c.deviceId, c);
  return [...byDevice.values()].map((c) => ({ deviceId: c.deviceId, name: c.name, terminal: c.terminal, ip: c.ip, since: c.since }));
}

function broadcastDevices() {
  const msg = JSON.stringify({ type: 'devices', list: deviceList() });
  for (const c of clients) if (c.ready) send(c, msg);
}

function onHello(c: Client, m: Record<string, unknown>) {
  c.deviceId = String(m.deviceId ?? '');
  c.name = String(m.name ?? 'Appareil').slice(0, 40);
  c.terminal = String(m.terminal ?? 'C1').toUpperCase().slice(0, 6);
  if (!c.deviceId) return send(c, { type: 'error', message: 'Appareil non identifié' });
  c.ready = true;
  send(c, { type: 'snapshot', serverId, seq, data: pickData(store.getState()), ack: acks[c.deviceId] ?? 0, serverTime: Date.now() });
  broadcastDevices();
}

function onAction(c: Client, m: Record<string, unknown>) {
  if (!c.ready) return;
  const name = m.name as SyncedAction;
  const clientSeq = Number(m.clientSeq);
  const raw = (m.ctx ?? {}) as Partial<ActionCtx>;
  if (!ACTIONS.has(name) || !Array.isArray(m.args) || !Number.isFinite(clientSeq)) return send(c, { type: 'error', message: `Action invalide (${String(name)})` });
  if (clientSeq <= (acks[c.deviceId] ?? 0)) return; // déjà appliquée (renvoi après coupure)
  const ctx: ActionCtx = {
    now: Number(raw.now) || Date.now(),
    ids: Array.isArray(raw.ids) ? raw.ids.map(String) : [],
    userId: typeof raw.userId === 'string' ? raw.userId : null,
    terminal: String(raw.terminal || c.terminal || 'C1').toUpperCase(),
  };
  commit(c.deviceId, clientSeq, name, m.args, ctx);
}

/** Applique une action, l'inscrit au journal et la diffuse à tous les appareils */
function commit(deviceId: string, clientSeq: number, name: SyncedAction, args: unknown[], ctx: ActionCtx) {
  let error: string | undefined;
  let result: unknown;
  try {
    result = applyTo({ name, args, ctx });
    const r = result as { ok?: boolean; error?: string } | undefined;
    if (r && typeof r === 'object' && r.ok === false) error = r.error;
  } catch (e) {
    console.error('Action en erreur :', name, e);
    error = 'Erreur interne du serveur';
  }
  seq++;
  acks[deviceId] = clientSeq;
  const msg: Applied = { type: 'applied', seq, deviceId, clientSeq, name, args, ctx, error };
  const line = JSON.stringify(msg);
  fs.appendFileSync(JOURNAL, `${line}\n`);
  if (db && !error) {
    const payload = JSON.stringify({ app: 'da-coffee-server', serverId, seq, acks, savedAt: new Date().toISOString(), data: pickData(store.getState()) });
    dbWrite = dbWrite.then(() => db.query(
      `INSERT INTO app_state (id, payload, seq, updated_at) VALUES (1, $1::jsonb, $2, now())
       ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, seq = EXCLUDED.seq, updated_at = now()`, [payload, seq],
    )).catch((e: Error) => console.error('Écriture PostgreSQL impossible :', e.message));
  }
  for (const other of clients) if (other.ready) send(other, line);
  scheduleSnapshot();
  syncActionsTotal[error ? 'error' : 'success']++;
  if (!error) afterAction(name, result);
}

/** Action décidée par le serveur lui-même (journal d'activité des envois d'email) */
function serverAction(name: SyncedAction, args: unknown[]) {
  const clientSeq = (acks.server ?? 0) + 1;
  commit('server', clientSeq, name, args, { now: Date.now(), ids: [], userId: 'system', terminal: 'SRV' });
}

/** Message affiché sur tous les appareils (clé française, traduite par l'application) */
function notice(kind: 'success' | 'error' | 'info', key: string, vars: (string | number)[] = []) {
  const msg = JSON.stringify({ type: 'notice', kind, key, vars });
  for (const c of clients) if (c.ready) send(c, msg);
}

/** Rapports X / Z envoyés par email à chaque clôture */
function afterAction(name: SyncedAction, result: unknown) {
  const value = (result as { ok?: boolean; value?: unknown } | undefined)?.value;
  if (!value) return;
  const cfg = mailer.config;
  const to = mailer.verifiedEmails();
  if (to.length === 0) return;
  const data = pickData(store.getState());
  let mail: { subject: string; text: string; html: string } | null = null;
  let label = '';
  if (name === 'closeCash' && cfg.sendX) {
    const session = value as CashSession;
    mail = xReportMail(data, session);
    label = `X n°${session.xNumber}`;
  } else if (name === 'closeDay' && cfg.sendZ) {
    const z = value as ZReport;
    mail = zReportMail(data, z);
    label = `Z n°${z.number}`;
  }
  if (!mail) return;
  const m = mail;
  mailer
    .send(to, m.subject, m.text, m.html)
    .then(() => {
      serverAction('log', ['Rapport envoyé par email', `${label} → ${to.join(', ')}`]);
      notice('success', 'Rapport {0} envoyé par email à {1}', [label, to.join(', ')]);
    })
    .catch((e: Error) => {
      console.error('Envoi email impossible :', e.message);
      serverAction('log', ['Échec de l’envoi par email', `${label} – ${e.message}`]);
      notice('error', 'Le rapport {0} n’a pas pu être envoyé par email : {1}', [label, e.message]);
    });
}

// ---------------------------------------------------------------------------- HTTP
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

function serveStatic(req: http.IncomingMessage, res: http.ServerResponse) {
  let pathname: string;
  try {
    // decodeURIComponent lève une exception sur « /% » : sans ce garde-fou, une seule requête arrêtait le serveur
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://local').pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  let file = path.normalize(path.join(DIST, pathname));
  if (file !== DIST && !file.startsWith(DIST + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  if (!fs.existsSync(file)) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Application non construite : lancez « npm run build » puis relancez le serveur.');
    return;
  }
  const immutable = file.includes(`${path.sep}assets${path.sep}`);
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  fs.createReadStream(file).pipe(res);
}

function serveMetrics(res: http.ServerResponse) {
  const memory = process.memoryUsage();
  const metrics = [
    '# HELP da_coffee_server_uptime_seconds Server uptime in seconds.',
    '# TYPE da_coffee_server_uptime_seconds gauge',
    `da_coffee_server_uptime_seconds ${Math.floor((Date.now() - startedAt) / 1000)}`,
    '# HELP da_coffee_server_sequence Latest synchronized action sequence.',
    '# TYPE da_coffee_server_sequence gauge',
    `da_coffee_server_sequence ${seq}`,
    '# HELP da_coffee_sync_clients_connected Number of synchronized devices currently connected.',
    '# TYPE da_coffee_sync_clients_connected gauge',
    `da_coffee_sync_clients_connected ${deviceList().length}`,
    '# HELP da_coffee_websocket_connections_total Total WebSocket connections accepted.',
    '# TYPE da_coffee_websocket_connections_total counter',
    `da_coffee_websocket_connections_total ${websocketConnectionsTotal}`,
    '# HELP da_coffee_sync_actions_total Synchronized actions processed by outcome.',
    '# TYPE da_coffee_sync_actions_total counter',
    `da_coffee_sync_actions_total{result="success"} ${syncActionsTotal.success}`,
    `da_coffee_sync_actions_total{result="error"} ${syncActionsTotal.error}`,
    '# HELP process_resident_memory_bytes Resident memory size in bytes.',
    '# TYPE process_resident_memory_bytes gauge',
    `process_resident_memory_bytes ${memory.rss}`,
    '# HELP process_heap_used_bytes Process heap used in bytes.',
    '# TYPE process_heap_used_bytes gauge',
    `process_heap_used_bytes ${memory.heapUsed}`,
    '# HELP process_heap_total_bytes Process heap allocated in bytes.',
    '# TYPE process_heap_total_bytes gauge',
    `process_heap_total_bytes ${memory.heapTotal}`,
  ];
  res.writeHead(200, {
    'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(`${metrics.join('\n')}\n`);
}

// ---------------------------------------------------------------------------- Prévisions (service Python, dossier ml/)
const ML_URL = (process.env.ML_URL ?? 'http://127.0.0.1:8000').replace(/\/+$/, '');
const ML_ROUTES: Record<string, 'GET' | 'POST'> = { health: 'GET', predictions: 'GET', train: 'POST', feedback: 'POST' };

/** Relais vers le service de prévisions : les tablettes ne parlent qu'à ce serveur */
function proxyMl(req: http.IncomingMessage, res: http.ServerResponse, route: string) {
  const json = (status: number, body: unknown) => {
    if (!res.headersSent) res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (ML_ROUTES[route] !== req.method) return json(404, { error: 'Inconnu' });
  const upstream = http.request(
    `${ML_URL}/${route}`,
    { method: req.method, headers: { 'Content-Type': 'application/json' }, timeout: 20_000 },
    (r) => {
      res.writeHead(r.statusCode ?? 502, { 'Content-Type': r.headers['content-type'] ?? 'application/json', 'Cache-Control': 'no-store' });
      r.pipe(res);
    },
  );
  upstream.on('timeout', () => upstream.destroy(new Error('délai dépassé')));
  upstream.on('error', () => json(503, { error: 'Service de prévisions indisponible', unavailable: true }));
  if (req.method === 'POST') req.pipe(upstream);
  else upstream.end();
}

// ---------------------------------------------------------------------------- API email (réservée à l'admin)
const pinFailures = new Map<string, { n: number; until: number }>();

function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 100_000) {
        reject(new Error('Requête trop volumineuse'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error('Requête invalide'));
      }
    });
    req.on('error', reject);
  });
}

function checkAdmin(ip: string, pin: unknown) {
  const f = pinFailures.get(ip);
  if (f && f.until > Date.now()) throw new Error('Trop d’essais, réessayez dans une minute');
  const ok = store.getState().users.some((u) => u.active && u.role === 'admin' && u.pin === String(pin ?? ''));
  if (!ok) {
    const n = (f?.n ?? 0) + 1;
    pinFailures.set(ip, { n, until: n >= 5 ? Date.now() + 60000 : 0 });
    throw new Error('Code PIN administrateur incorrect');
  }
  pinFailures.delete(ip);
}

async function handleMailApi(req: http.IncomingMessage, res: http.ServerResponse, route: string) {
  const reply = (status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  try {
    if (route === 'status' && req.method === 'GET') return reply(200, mailer.status());
    if (req.method !== 'POST') return reply(405, { error: 'Méthode non autorisée' });
    const body = await readJson(req);
    checkAdmin(req.socket.remoteAddress ?? '', body.pin);
    const establishment = store.getState().settings.name;
    switch (route) {
      case 'config':
        mailer.setConfig(body as Parameters<typeof mailer.setConfig>[0]);
        serverAction('log', ['Paramètres email modifiés', mailer.config.smtp ? `${mailer.config.smtp.host}:${mailer.config.smtp.port}` : '']);
        return reply(200, mailer.status());
      case 'verify': {
        const email = await mailer.requestVerification(String(body.email ?? ''), establishment);
        return reply(200, { ...mailer.status(), sentTo: email });
      }
      case 'confirm': {
        const email = mailer.confirmVerification(String(body.email ?? ''), String(body.code ?? ''));
        serverAction('log', ['Adresse email validée', email]);
        return reply(200, mailer.status());
      }
      case 'remove':
        mailer.removeRecipient(String(body.email ?? ''));
        serverAction('log', ['Adresse email retirée', String(body.email ?? '')]);
        return reply(200, mailer.status());
      case 'test':
        await mailer.send(
          mailer.verifiedEmails(),
          `${establishment} – email de test`,
          'Les rapports X et Z de la caisse seront envoyés à cette adresse à chaque clôture.',
          '<p>Les rapports X et Z de la caisse seront envoyés à cette adresse à chaque clôture.</p>',
        );
        return reply(200, mailer.status());
      default:
        return reply(404, { error: 'Inconnu' });
    }
  } catch (e) {
    return reply(400, { error: (e as Error).message });
  }
}

const server = http.createServer((req, res) => {
  try {
    handleRequest(req, res);
  } catch (e) {
    // Une requête en erreur ne doit jamais arrêter le serveur (et couper toutes les tablettes)
    console.error('Requête en erreur :', req.method, req.url, e);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

function handleRequest(req: http.IncomingMessage, res: http.ServerResponse) {
  // L'application peut être servie depuis une autre adresse que le serveur
  if (req.url?.startsWith('/api/')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }
  }
  if (req.url?.startsWith('/api/mail/')) {
    void handleMailApi(req, res, req.url.slice('/api/mail/'.length).split('?')[0]);
    return;
  }
  if (req.url?.startsWith('/api/ml/')) {
    proxyMl(req, res, req.url.slice('/api/ml/'.length).split('?')[0]);
    return;
  }
  if (req.url?.startsWith('/api/info')) {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ app: 'da-coffee-server', version: 1, serverId, seq, time: Date.now(), devices: deviceList() }));
    return;
  }
  const routePath = req.url?.split('?')[0];
  if (routePath === '/healthz') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ status: 'ok', uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000) }));
    return;
  }
  if (routePath === '/metrics') {
    if (req.method !== 'GET') {
      res.writeHead(405).end();
      return;
    }
    serveMetrics(res);
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }
  serveStatic(req, res);
}

const wss = new WebSocketServer({ server, path: '/sync', maxPayload: 64 * 1024 * 1024 });

wss.on('connection', (ws, req) => {
  websocketConnectionsTotal++;
  const c: Client = { ws, ip: req.socket.remoteAddress?.replace('::ffff:', '') ?? '', alive: true, ready: false, deviceId: '', name: '', terminal: 'C1', since: Date.now() };
  clients.add(c);
  ws.on('pong', () => (c.alive = true));
  ws.on('message', (buf) => {
    let m: Record<string, unknown>;
    try {
      m = JSON.parse(String(buf));
    } catch {
      return;
    }
    if (m.type === 'hello') onHello(c, m);
    else if (m.type === 'action') onAction(c, m);
  });
  ws.on('close', () => {
    clients.delete(c);
    broadcastDevices();
  });
});

setInterval(() => {
  for (const c of clients) {
    if (!c.alive) {
      c.ws.terminate();
      continue;
    }
    c.alive = false;
    c.ws.ping();
  }
}, 20000);

async function shutdown() {
  console.log('\nArrêt : enregistrement des données…');
  writeSnapshot();
  await dbWrite;
  await db?.end();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

async function start() {
  if (db) {
    await db.query('CREATE TABLE IF NOT EXISTS app_state (id smallint PRIMARY KEY CHECK (id = 1), payload jsonb NOT NULL, seq bigint NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())');
    const result = await db.query('SELECT payload FROM app_state WHERE id = 1');
    if (result.rows[0]) fs.writeFileSync(STATE_FILE, JSON.stringify(result.rows[0].payload));
  }
  load();
  server.listen(PORT, HOST, () => {
  const ips = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i!.address);
  console.log(`\n☕ Serveur DA Coffee démarré (données : ${DATA_DIR})`);
  console.log(`   Sur ce poste : http://localhost:${PORT}`);
  // Dans Docker, les adresses vues ici sont celles du conteneur : les tablettes utilisent celle de la machine hôte
  if (fs.existsSync('/.dockerenv')) console.log(`   Tablettes    : http://<adresse-IP-de-la-machine-hôte>:${PORT}`);
  else for (const ip of ips) console.log(`   Tablettes    : http://${ip}:${PORT}`);
  if (!fs.existsSync(path.join(DIST, 'index.html'))) console.log('   ⚠ dist/ absent : lancez « npm run build » pour servir l’application.');
  console.log(`   Fuseau horaire : ${process.env.TZ} · actions enregistrées : ${seq}`);
  const ms = mailer.status();
  console.log(`   Emails : ${ms.dryRun ? 'mode test (server-data/outbox)' : ms.smtp ? ms.smtp.host : 'non configuré'} · ${ms.recipients.length} adresse(s) validée(s)\n`);
  });
}
start().catch((e: Error) => { console.error('Démarrage impossible :', e.message); process.exit(1); });
