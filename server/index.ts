/**
 * Serveur de synchronisation DA Coffee.
 *
 * - Sert l'application (dossier dist/) : les tablettes ouvrent simplement http://<ip-du-serveur>:3000
 * - Reçoit les actions des appareils par WebSocket (/sync), fixe leur ordre et les diffuse à tous
 * - Conserve les données sur disque, à l'épreuve des coupures de courant (disk.ts) :
 *   server-data/state.json + journal.ndjson, la copie précédente, backups/ (30 jours)
 *
 * - Facultatif : PostgreSQL (DATABASE_URL) reçoit chaque action et un état complet périodique (storage-pg.ts)
 *
 * Lancement : npm start   (variables : PORT, HOST, DATA_DIR, TZ, DATABASE_URL, ML_URL, ML_CODE_DIR, ML_RUNTIME_DIR)
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { createAppState, migrateData, pickData, STORE_KEY, SYNCED_ACTIONS, type AppState, type SyncedAction } from '../src/store/core';
import { runInCtx, type ActionCtx } from '../src/store/ctx';
import type { CashSession, OrderLine, Station, ZReport } from '../src/types';
import { createMailer } from './mail';
import { xReportMail, zReportMail } from './reportEmail';
import { openPgStorage, type PgStorage } from './storage-pg';
import { createDeviceRegistry } from './devices';
import { checkFolder, createExternalBackup } from './external-backup';
import { createPrinting, STATIONS } from './printing';
import { createMlService } from './ml-service';
import { createDisk, type DiskRead } from './disk';
import { sameHash } from '../src/lib/pin';

if (!process.env.TZ) process.env.TZ = 'Africa/Tunis';

const ROOT = path.resolve(process.env.APP_ROOT ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? '0.0.0.0';
const DIST = path.join(ROOT, 'dist');
/** Version de l'application (affichée, et comparée quand une nouvelle version de l'application Windows est lancée) */
const APP_VERSION = (() => {
  if (process.env.APP_VERSION) return process.env.APP_VERSION;
  try {
    return String(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version ?? '');
  } catch {
    return '';
  }
})();
const DATA_DIR = path.resolve(process.env.DATA_DIR ?? path.join(ROOT, 'server-data'));
const BACKUPS = path.join(DATA_DIR, 'backups');
const DATABASE_URL = process.env.DATABASE_URL;
/** Intervalle entre deux états complets dans PostgreSQL (le journal couvre l'intervalle) */
const PG_SNAPSHOT_MS = Math.max(1, Number(process.env.PG_SNAPSHOT_MINUTES ?? 30)) * 60_000;
let pgStore: PgStorage | null = null;
let lastPgSnapshot = 0;
let pgSnapshotTimer: NodeJS.Timeout | undefined;
const startedAt = Date.now();
let websocketConnectionsTotal = 0;
const syncActionsTotal = { success: 0, error: 0 };

const disk = createDisk(DATA_DIR, BACKUPS);
const mailer = createMailer(DATA_DIR);
const devicesRegistry = createDeviceRegistry(DATA_DIR);
/** Le PC du serveur (127.0.0.1) est autorisé sans association (TRUST_LOOPBACK=0 pour l'interdire) */
const TRUST_LOOPBACK = process.env.TRUST_LOOPBACK !== '0';

const LOOPBACK = /^(127\.|::1$|::ffff:127\.)/;
/** Adresse du client (derrière le proxy de développement Vite : l'adresse transmise) */
function clientIp(req: http.IncomingMessage) {
  const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  return (forwarded[0] ?? req.socket.remoteAddress ?? '').replace('::ffff:', '');
}
function isLocal(req: http.IncomingMessage) {
  if (!TRUST_LOOPBACK) return false;
  const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  return LOOPBACK.test(req.socket.remoteAddress ?? '') && forwarded.every((ip) => LOOPBACK.test(ip));
}
/** Appareil autorisé à appeler l'API : PC du serveur, ou tablette associée (en-tête Authorization: Bearer <clé>) */
function authorized(req: http.IncomingMessage) {
  if (isLocal(req)) return { local: true as const, id: 'local' };
  const token = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization ?? ''))?.[1];
  const device = devicesRegistry.verify(token);
  if (!device) return null;
  devicesRegistry.touch(device, clientIp(req));
  return { local: false as const, id: device.id };
}

// ---------------------------------------------------------------------------- État
const store: StoreApi<AppState> = createStore<AppState>()(createAppState);
const ACTIONS = new Set<string>(SYNCED_ACTIONS);
let serverId: string = randomUUID();
let seq = 0;
let acks: Record<string, number> = {};

/** Copie complète hors du PC (même format que « Télécharger une sauvegarde ») */
const externalBackup = createExternalBackup(DATA_DIR, {
  payload: () => JSON.stringify({ app: STORE_KEY, version: 1, exportedAt: new Date().toISOString(), data: pickData(store.getState()) }),
  seq: () => seq,
  envDir: process.env.EXTERNAL_BACKUP_DIR,
});
let backupAlerted = false;

/** Bons de préparation imprimés par le serveur sur l'imprimante de chaque poste */
const printing = createPrinting(DATA_DIR, (station, message) => {
  const label = { bar: 'Bar', cuisine: 'Cuisine', chicha: 'Chicha' }[station];
  console.error(`Impression impossible (${label}) :`, message);
  notice('error', 'Impression impossible au poste {0} : {1}', [label, message]);
});

function printSent(orderId: string, lines: OrderLine[], reprint = false) {
  const st = store.getState();
  const order = st.orders.find((o) => o.id === orderId);
  if (!order || !lines.length) return Promise.resolve({ unconfigured: [] as Station[], failed: 0 });
  return printing.printPrep(st, order, lines, reprint);
}

/** Lance la sauvegarde externe ; en cas d'échec, les tablettes sont prévenues (une fois par série d'échecs) */
function runExternalBackup(reason: string) {
  if (!externalBackup.status().configured) return Promise.resolve(null);
  return externalBackup.run(reason).then((r) => {
    if (r.ok) {
      backupAlerted = false;
      console.log(`💾 Sauvegarde externe (${reason}) : ${r.file}`);
    } else {
      console.error(`Sauvegarde externe impossible (${reason}) :`, r.error);
      if (!backupAlerted) {
        backupAlerted = true;
        serverAction('log', ['Sauvegarde externe impossible', `${reason} – ${r.error}`]);
        notice('error', 'Sauvegarde externe impossible : {0}', [r.error]);
      }
    }
    return r;
  });
}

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
  const r = disk.read();
  if (r.snapshot) {
    serverId = r.snapshot.serverId ?? serverId;
    seq = r.snapshot.seq;
    acks = r.snapshot.acks ?? {};
    store.setState(r.snapshot.data as Partial<AppState>);
  }
  for (const m of r.entries as unknown as Applied[]) {
    try {
      applyTo(m);
    } catch (e) {
      console.error('Rejeu journal :', m.name, e);
    }
    seq = m.seq;
    acks[m.deviceId] = Math.max(acks[m.deviceId] ?? 0, m.clientSeq);
  }
  if (r.entries.length) console.log(`↺ ${r.entries.length} action(s) récupérée(s) depuis le journal`);
  // Reprise depuis une copie : des actions ont pu être perdues si elles ne mènent pas jusqu'à la dernière connue
  const lossy = r.reached < r.maxKnown || r.fromBackup;
  const kept = r.recovered || lossy ? disk.quarantine(r) : [];
  // Nouvel identifiant : chaque tablette garde une copie de ses données avant de reprendre celles du serveur
  if (lossy) serverId = randomUUID();
  const before = store.getState().counters.schema ?? 1;
  store.setState(migrateData(pickData(store.getState())));
  if (before !== store.getState().counters.schema) console.log(`⇧ Données mises à niveau (format v${store.getState().counters.schema})`);
  writeSnapshot();
  if (r.recovered || lossy) reportRecovery(r, lossy, kept);
}

/** Message aux tablettes qui se connectent dans l'heure qui suit une restauration avec perte possible */
let recoveryNotice: { kind: 'error'; key: string; vars: string[] } | null = null;

/** Reprise après des données abîmées : console, journal d'activité et, si des ventes ont pu manquer, les tablettes */
function reportRecovery(r: DiskRead, lossy: boolean, kept: string[]) {
  const what = r.stateDamaged ? 'state.json illisible (arrêt brutal ?)' : 'state.json absent ou incomplet';
  const copies = kept.length ? ` Fichiers mis de côté dans backups/ : ${kept.join(', ')}.` : '';
  if (!lossy) {
    const detail = `${what} : repris depuis ${r.source ? `${r.source} et le journal` : 'le journal'}, aucune action perdue (${r.reached} actions).${copies}`;
    console.log(`↺ Données récupérées : ${detail}`);
    serverAction('log', ['Données récupérées', detail]);
    return;
  }
  const savedAt = r.snapshot?.savedAt ? new Date(r.snapshot.savedAt) : null;
  const when = savedAt && !Number.isNaN(savedAt.getTime()) ? savedAt.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '?';
  const missing = r.maxKnown > r.reached ? `actions ${r.reached + 1} à ${r.maxKnown} non reprises` : 'les actions faites après cette copie peuvent manquer';
  const detail = `${what} : repris depuis ${r.source || 'le journal'} (copie du ${when}), ${missing}. Chaque tablette garde une copie de ses données.${copies}`;
  console.error(`⚠ Données restaurées depuis une sauvegarde : ${detail}`);
  serverAction('log', ['Données restaurées depuis une sauvegarde', detail]);
  recoveryNotice = {
    kind: 'error',
    key: 'Données restaurées automatiquement depuis la copie du {0} : vérifiez les ventes faites depuis. Chaque tablette a gardé une copie de ses données (Paramètres › Sauvegarde).',
    vars: [when],
  };
  setTimeout(() => (recoveryNotice = null), 60 * 60_000).unref();
}

let snapshotTimer: NodeJS.Timeout | undefined;
let sinceSnapshot = 0;

/** Écrit l'état complet sur disque ; dans PostgreSQL au plus toutes les PG_SNAPSHOT_MINUTES (ou si `toDatabase`) */
function writeSnapshot(toDatabase = false) {
  clearTimeout(snapshotTimer);
  snapshotTimer = undefined;
  sinceSnapshot = 0;
  const body = JSON.stringify({ app: 'da-coffee-server', serverId, seq, acks, savedAt: new Date().toISOString(), data: pickData(store.getState()) });
  try {
    disk.save(body);
  } catch (e) {
    // Fichier momentanément verrouillé (antivirus…) : les actions restent dans le journal, on réessaie
    console.error('Enregistrement de l’état impossible, nouvel essai dans 10 s :', (e as Error).message);
    snapshotTimer = setTimeout(writeSnapshot, 10_000);
  }
  if (pgStore) {
    const due = Date.now() - lastPgSnapshot >= PG_SNAPSHOT_MS;
    if (toDatabase || due) {
      clearTimeout(pgSnapshotTimer);
      pgSnapshotTimer = undefined;
      lastPgSnapshot = Date.now();
      pgStore.saveSnapshot(seq, body);
    } else if (!pgSnapshotTimer) {
      pgSnapshotTimer = setTimeout(() => {
        pgSnapshotTimer = undefined;
        writeSnapshot(true);
      }, PG_SNAPSHOT_MS - (Date.now() - lastPgSnapshot));
    }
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
  /** Connexion depuis le PC du serveur */
  local: boolean;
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
  if (!c.local) {
    const device = devicesRegistry.verify(m.token, c.deviceId);
    if (!device) {
      send(c, { type: 'auth-required' });
      c.ws.close(4401, 'association requise');
      return;
    }
    devicesRegistry.touch(device, c.ip);
  }
  c.ready = true;
  send(c, { type: 'snapshot', serverId, seq, data: pickData(store.getState()), ack: acks[c.deviceId] ?? 0, serverTime: Date.now() });
  if (recoveryNotice) send(c, { type: 'notice', ...recoveryNotice });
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
  disk.append(`${line}\n`); // sur le disque avant d'être diffusée
  pgStore?.appendAction(seq, line);
  for (const other of clients) if (other.ready) send(other, line);
  // Clôture de journée : état complet tout de suite dans PostgreSQL (le service de prévisions le lit)
  if (name === 'sendOrder' && !error && result) void printSent(String(args[0]), (result as { lines: OrderLine[] }).lines);
  if (name === 'closeDay' && !error) {
    writeSnapshot(true);
    void runExternalBackup('Clôture de journée (Z)');
  } else scheduleSnapshot();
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
  '.webp': 'image/webp',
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
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    // Fichier absent (ancienne version d'un script…) : 404, pas la page — le mode hors ligne ne doit pas l'enregistrer à sa place
    if (path.extname(pathname)) {
      res.writeHead(404).end();
      return;
    }
    file = path.join(DIST, 'index.html');
  }
  if (!fs.existsSync(file)) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Application non construite : lancez « npm run build » puis relancez le serveur.');
    return;
  }
  const immutable = file.includes(`${path.sep}assets${path.sep}`);
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  // pipeline referme le fichier même si le navigateur coupe la connexion (sinon il reste verrouillé sous Windows)
  pipeline(fs.createReadStream(file), res, () => {});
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
    ...(() => {
      const b = externalBackup.status();
      if (!b.configured) return [];
      const failing = !!b.lastError && (!b.lastSuccess || b.lastError.at > b.lastSuccess.at);
      return [
        '# HELP da_coffee_backup_last_success_timestamp_seconds Last successful external backup (Unix time).',
        '# TYPE da_coffee_backup_last_success_timestamp_seconds gauge',
        `da_coffee_backup_last_success_timestamp_seconds ${Math.floor((b.lastSuccess?.at ?? 0) / 1000)}`,
        '# HELP da_coffee_backup_failing 1 when the latest external backup attempt failed.',
        '# TYPE da_coffee_backup_failing gauge',
        `da_coffee_backup_failing ${failing ? 1 : 0}`,
      ];
    })(),
    ...(pgStore
      ? [
          '# HELP da_coffee_postgres_pending_writes PostgreSQL writes waiting in the queue.',
          '# TYPE da_coffee_postgres_pending_writes gauge',
          `da_coffee_postgres_pending_writes ${pgStore.stats().pending}`,
          '# HELP da_coffee_postgres_errors_total PostgreSQL write errors since start.',
          '# TYPE da_coffee_postgres_errors_total counter',
          `da_coffee_postgres_errors_total ${pgStore.stats().errors}`,
        ]
      : []),
  ];
  res.writeHead(200, {
    'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(`${metrics.join('\n')}\n`);
}

// ---------------------------------------------------------------------------- Prévisions (service Python, dossier ml/)
/**
 * Par défaut, le serveur gère lui-même le service (activé d'un bouton dans l'écran Prévisions, voir ml-service.ts).
 * ML_URL : service installé à part (Docker Compose…), que le serveur se contente de relayer.
 */
const ML_EXTERNAL = (process.env.ML_URL ?? '').trim().replace(/\/+$/, '');
const mlService = ML_EXTERNAL
  ? null
  : createMlService({
      dataDir: DATA_DIR,
      codeDir: path.resolve(process.env.ML_CODE_DIR ?? path.join(ROOT, 'ml')),
      runtimeDir: path.resolve(process.env.ML_RUNTIME_DIR ?? path.join(path.dirname(DATA_DIR), 'ml-runtime')),
      log: (m) => console.log(m),
      onReady: (first) => {
        if (first) notice('success', 'Prévisions activées : premier calcul en cours.');
      },
    });
const ML_ROUTES: Record<string, 'GET' | 'POST'> = { health: 'GET', predictions: 'GET', train: 'POST', feedback: 'POST' };

/** État du service pour l'écran Prévisions (installation, démarrage, erreur…) */
async function handleMlService(req: http.IncomingMessage, res: http.ServerResponse, action: string) {
  const reply = (status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (!mlService) {
    if (action !== '' || req.method !== 'GET') return reply(409, { error: 'Service de prévisions installé à part' });
    const ok = await new Promise<boolean>((resolve) => {
      const r = http.get(`${ML_EXTERNAL}/health`, { timeout: 3_000 }, (up) => {
        up.resume();
        resolve(up.statusCode === 200);
      });
      r.on('timeout', () => r.destroy());
      r.on('error', () => resolve(false));
    });
    return reply(200, { managed: false, enabled: true, state: ok ? 'running' : 'unreachable' });
  }
  if (action === '' && req.method === 'GET') return reply(200, mlService.status());
  if (action === '/enable' && req.method === 'POST') {
    const was = mlService.status().enabled;
    const s = mlService.enable();
    if (!was) serverAction('log', ['Prévisions activées', '']);
    return reply(200, s);
  }
  if (action === '/disable' && req.method === 'POST') {
    const s = await mlService.disable();
    serverAction('log', ['Prévisions désactivées', '']);
    return reply(200, s);
  }
  reply(404, { error: 'Inconnu' });
}

/** Relais vers le service de prévisions : les tablettes ne parlent qu'à ce serveur */
function proxyMl(req: http.IncomingMessage, res: http.ServerResponse, route: string) {
  const json = (status: number, body: unknown) => {
    if (!res.headersSent) res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (route === 'service' || route.startsWith('service/')) return void handleMlService(req, res, route.slice('service'.length)).catch(() => json(500, { error: 'Erreur' }));
  if (ML_ROUTES[route] !== req.method) return json(404, { error: 'Inconnu' });
  const target = mlService ? mlService.url() : ML_EXTERNAL;
  if (!target) return json(503, { error: 'Service de prévisions indisponible', unavailable: true });
  const upstream = http.request(
    `${target}/${route}`,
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

// ---------------------------------------------------------------------------- Association des appareils
async function handleDevicesApi(req: http.IncomingMessage, res: http.ServerResponse, route: string) {
  const reply = (status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  try {
    const ip = clientIp(req);
    // Une nouvelle tablette échange le code affiché par le gérant contre sa clé
    if (route === '/api/pair' && req.method === 'POST') {
      const body = await readJson(req);
      const r = devicesRegistry.pair(String(body.code ?? ''), String(body.deviceId ?? ''), String(body.name ?? ''), ip);
      if ('error' in r) return reply(r.error.startsWith('Trop') ? 429 : 400, r);
      console.log(`🔗 Appareil associé : ${String(body.name ?? 'Tablette')} (${ip})`);
      serverAction('log', ['Appareil associé', `${String(body.name ?? 'Tablette').slice(0, 40)} – ${ip}`]);
      return reply(200, { token: r.token });
    }
    const auth = authorized(req);
    if (!auth) return reply(401, { error: 'Appareil non associé', auth: true });
    if (route === '/api/devices' && req.method === 'GET') {
      const online = new Set(deviceList().map((d) => d.deviceId));
      return reply(200, { devices: devicesRegistry.list().map((d) => ({ ...d, online: online.has(d.id) })) });
    }
    if (req.method !== 'POST') return reply(405, { error: 'Méthode non autorisée' });
    const body = await readJson(req);
    if (route === '/api/devices/code') {
      const user = checkRole(ip, body.userId, body.pinHash, ['admin', 'gerant'], 'Réservé au gérant ou à l’administrateur');
      return reply(200, devicesRegistry.issueCode(user.id));
    }
    if (route === '/api/devices/revoke') {
      checkRole(ip, body.userId, body.pinHash, ['admin', 'gerant'], 'Réservé au gérant ou à l’administrateur');
      const id = String(body.id ?? '');
      if (!devicesRegistry.revoke(id)) return reply(404, { error: 'Appareil inconnu' });
      for (const c of clients) if (c.deviceId === id && !c.local) c.ws.close(4401, 'appareil retiré');
      serverAction('log', ['Appareil retiré', id]);
      return reply(200, { ok: true });
    }
    return reply(404, { error: 'Inconnu' });
  } catch (e) {
    return reply(400, { error: (e as Error).message });
  }
}

// ---------------------------------------------------------------------------- Imprimantes des postes
async function handlePrintApi(req: http.IncomingMessage, res: http.ServerResponse, route: string) {
  const reply = (status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  try {
    if (!authorized(req)) return reply(401, { error: 'Appareil non associé', auth: true });
    if (route === '/api/print/status' && req.method === 'GET') {
      return reply(200, { ...printing.status(), printers: await printing.listSystemPrinters().catch(() => []) });
    }
    if (req.method !== 'POST') return reply(405, { error: 'Méthode non autorisée' });
    const body = await readJson(req);
    // Réimpression depuis l'écran d'un poste ou la commande (tout appareil associé)
    if (route === '/api/print/prep') {
      const order = store.getState().orders.find((o) => o.id === body.orderId);
      if (!order) return reply(404, { error: 'Commande introuvable' });
      const ids = new Set(Array.isArray(body.lineIds) ? body.lineIds.map(String) : []);
      const r = await printSent(order.id, order.lines.filter((l) => ids.has(l.id)), body.reprint !== false);
      return reply(200, r);
    }
    const ip = clientIp(req);
    if (route === '/api/print/test') {
      checkRole(ip, body.userId, body.pinHash, ['admin', 'gerant'], 'Réservé au gérant ou à l’administrateur');
      const station = String(body.station) as Station;
      if (!STATIONS.includes(station)) return reply(400, { error: 'Poste inconnu' });
      await printing.test(station, store.getState().settings.paperWidth === 58 ? 58 : 80);
      return reply(200, { ok: true });
    }
    if (route === '/api/print/config') {
      checkAdmin(ip, body.userId, body.pinHash);
      const config = printing.configure({ stations: body.stations as never });
      serverAction('log', ['Imprimantes des postes modifiées', STATIONS.map((s) => `${s} : ${config.stations[s].kind}`).join(', ')]);
      return reply(200, { ...printing.status() });
    }
    return reply(404, { error: 'Inconnu' });
  } catch (e) {
    return reply(400, { error: (e as Error).message });
  }
}

// ---------------------------------------------------------------------------- Sauvegarde externe (réglages : admin)
/** Dossiers synchronisés présents sur ce PC (OneDrive, Google Drive) : proposés dans les réglages */
function backupSuggestions() {
  const candidates = [
    process.env.OneDriveCommercial, process.env.OneDriveConsumer, process.env.OneDrive,
    'G:\\Mon Drive', 'G:\\My Drive', path.join(os.homedir(), 'Google Drive'), path.join(os.homedir(), 'Dropbox'),
  ].filter((p): p is string => !!p && fs.existsSync(p));
  return [...new Set(candidates)].map((p) => path.join(p, 'Sauvegardes DA Coffee'));
}

async function handleBackupApi(req: http.IncomingMessage, res: http.ServerResponse, route: string) {
  const reply = (status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  try {
    if (!authorized(req)) return reply(401, { error: 'Appareil non associé', auth: true });
    if (route === '/api/backup/status' && req.method === 'GET') return reply(200, { ...externalBackup.status(), suggestions: backupSuggestions() });
    if (req.method !== 'POST') return reply(405, { error: 'Méthode non autorisée' });
    const body = await readJson(req);
    const ip = clientIp(req);
    if (route === '/api/backup/run') {
      checkRole(ip, body.userId, body.pinHash, ['admin', 'gerant'], 'Réservé au gérant ou à l’administrateur');
      const r = await runExternalBackup('Demandée depuis les réglages');
      if (!r) return reply(400, { error: 'Aucun dossier de sauvegarde externe' });
      return reply(r.ok ? 200 : 400, r.ok ? { ...externalBackup.status() } : { error: r.error });
    }
    checkAdmin(ip, body.userId, body.pinHash);
    if (route === '/api/backup/test') {
      const r = checkFolder(String(body.dir ?? ''));
      return reply(r.ok ? 200 : 400, r.ok ? r : { error: r.error });
    }
    if (route === '/api/backup/config') {
      await externalBackup.configure({
        dir: String(body.dir ?? ''),
        keep: Number(body.keep) || undefined,
        intervalHours: Number(body.intervalHours) || undefined,
        encrypt: body.encrypt === true,
        password: typeof body.password === 'string' && body.password ? body.password : undefined,
      });
      serverAction('log', ['Sauvegarde externe configurée', String(body.dir ?? '') || 'désactivée']);
      // Premier essai tout de suite : l'administrateur voit le résultat
      if (externalBackup.status().configured) await runExternalBackup('Premier essai');
      return reply(200, externalBackup.status());
    }
    return reply(404, { error: 'Inconnu' });
  } catch (e) {
    return reply(400, { error: (e as Error).message });
  }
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

/** La personne connectée sur l'appareil est-elle bien un responsable ? (identifiant + empreinte de son PIN) */
function checkRole(ip: string, userId: unknown, pinHash: unknown, roles: string[], message: string) {
  const f = pinFailures.get(ip);
  if (f && f.until > Date.now()) throw new Error('Trop d’essais, réessayez dans une minute');
  const user = store.getState().users.find((u) => u.id === userId && u.active && roles.includes(u.role));
  if (!user || typeof pinHash !== 'string' || !sameHash(user.pinHash ?? '', pinHash)) {
    const n = (f?.n ?? 0) + 1;
    pinFailures.set(ip, { n, until: n >= 5 ? Date.now() + 60000 : 0 });
    throw new Error(message);
  }
  pinFailures.delete(ip);
  return user;
}

function checkAdmin(ip: string, userId: unknown, pinHash: unknown) {
  checkRole(ip, userId, pinHash, ['admin'], 'Réservé à l’administrateur');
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
    checkAdmin(clientIp(req), body.userId, body.pinHash);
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
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }
  }
  const route = req.url?.split('?')[0] ?? '';
  if (route.startsWith('/api/print/')) {
    void handlePrintApi(req, res, route);
    return;
  }
  if (route.startsWith('/api/backup/')) {
    void handleBackupApi(req, res, route);
    return;
  }
  if (route === '/api/pair' || route.startsWith('/api/devices')) {
    void handleDevicesApi(req, res, route);
    return;
  }
  if (route.startsWith('/api/info')) {
    // Public : de quoi reconnaître le serveur ; le détail est réservé aux appareils associés
    const auth = authorized(req);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(auth ? { app: 'da-coffee-server', version: 2, appVersion: APP_VERSION, paired: true, serverId, seq, time: Date.now(), devices: deviceList() } : { app: 'da-coffee-server', version: 2, paired: false }));
    return;
  }
  if (route.startsWith('/api/mail/') || route.startsWith('/api/ml/')) {
    if (!authorized(req)) {
      res.writeHead(401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: 'Appareil non associé', auth: true }));
      return;
    }
    if (route.startsWith('/api/mail/')) void handleMailApi(req, res, route.slice('/api/mail/'.length));
    else proxyMl(req, res, route.slice('/api/ml/'.length));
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
  const c: Client = { ws, ip: clientIp(req), local: isLocal(req), alive: true, ready: false, deviceId: '', name: '', terminal: 'C1', since: Date.now() };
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

// Sauvegarde externe automatique : vérifiée toutes les 10 minutes (et au démarrage)
setInterval(() => {
  if (externalBackup.due()) void runExternalBackup('Automatique');
}, 10 * 60_000).unref();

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

let stopping = false;
/** Enregistre tout (fichiers + PostgreSQL) avant l'arrêt ; false si un arrêt est déjà en cours */
async function saveBeforeExit() {
  if (stopping) return false;
  stopping = true;
  console.log('\nArrêt : enregistrement des données…');
  try {
    writeSnapshot(true);
    devicesRegistry.flush();
    await mlService?.stop();
    await pgStore?.close();
  } catch (e) {
    console.error('Enregistrement à l’arrêt incomplet :', (e as Error).message);
  }
  return true;
}
async function shutdown() {
  if (await saveBeforeExit()) process.exit(0);
}
// Application Windows : arrêt propre sans quitter le processus (remplacement par une nouvelle version)
(globalThis as { daCoffeeServer?: { stop: () => Promise<boolean> } }).daCoffeeServer = { stop: saveBeforeExit };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
// Arrêt brutal du serveur : le service de prévisions ne doit pas rester seul en mémoire
process.on('exit', () => mlService?.killNow());

/** Dernière action reprise depuis le disque (0 si rien d'utilisable : PostgreSQL prend alors le relais) */
function localLastSeq() {
  try {
    return disk.read().reached;
  } catch {
    return 0;
  }
}

/**
 * PostgreSQL et disque peuvent avoir pris du retard l'un sur l'autre (arrêt brutal, disque remplacé…) :
 * on repart de la source qui contient la dernière action, et l'autre est gardée en copie.
 */
async function recoverFromDatabase(storage: PgStorage) {
  const latest = await storage.loadLatest();
  const local = localLastSeq();
  if (latest.lastSeq <= local) return;
  if (!latest.snapshot && latest.journal.length && Number((JSON.parse(latest.journal[0]) as { seq: number }).seq) > local + 1) {
    throw new Error('le journal PostgreSQL ne fait pas suite aux données locales : restaurez une sauvegarde');
  }
  disk.replace(latest.snapshot, latest.journal);
  console.log(`↺ Reprise depuis PostgreSQL : ${latest.lastSeq - local} action(s) plus récentes que les données locales`);
}

server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `✘ Le port ${PORT} est déjà utilisé (un autre serveur DA Coffee est-il lancé ?).` : `✘ Serveur HTTP : ${e.message}`);
  process.exit(1);
});

async function start() {
  if (DATABASE_URL) {
    pgStore = await openPgStorage(DATABASE_URL);
    await recoverFromDatabase(pgStore);
  }
  load(); // le premier instantané part aussi vers PostgreSQL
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
  console.log(`   Emails : ${ms.dryRun ? 'mode test (server-data/outbox)' : ms.smtp ? ms.smtp.host : 'non configuré'} · ${ms.recipients.length} adresse(s) validée(s)`);
  if (devicesRegistry.count === 0) {
    const first = devicesRegistry.issueCode('console', 60 * 60_000);
    console.log(`   Association : aucune tablette associée. Code pour la première : ${first.code} (valable 1 h)`);
  } else console.log(`   Association : ${devicesRegistry.count} appareil(s) associé(s)`);
  const bk = externalBackup.status();
  console.log(`   Sauvegarde externe : ${bk.configured ? `${bk.dir}${bk.encrypted ? ' (chiffrée)' : ''}` : 'non configurée (Réglages › Sauvegarde externe)'}`);
  if (externalBackup.due()) void runExternalBackup('Au démarrage');
  console.log(`   PostgreSQL : ${pgStore ? `oui (état complet toutes les ${PG_SNAPSHOT_MS / 60_000} min + journal à chaque action)` : 'non (fichiers locaux seulement)'}`);
  console.log(`   Prévisions : ${ML_EXTERNAL ? `service externe (${ML_EXTERNAL})` : mlService?.status().enabled ? 'activées, démarrage du service…' : 'non activées (écran Prévisions › Activer les prévisions)'}\n`);
  mlService?.autoStart();
  });
}
start().catch((e: Error) => { console.error('Démarrage impossible :', e.message); process.exit(1); });
