/**
 * Client de synchronisation multi-appareils.
 *
 * Principe : chaque action est appliquée tout de suite sur l'appareil (affichage instantané),
 * mise en file d'attente, puis envoyée au serveur. Le serveur fixe l'ordre définitif et la
 * diffuse à tous les appareils, qui la rejouent à l'identique. Hors connexion, la file est
 * conservée et envoyée au retour du réseau.
 */
import { create } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { get as idbGet, set as idbSet } from 'idb-keyval';
import { setActionListener, useApp } from '../store/store';
import { createAppState, pickData, type AppState, type Data, type SyncedAction } from '../store/core';
import { runInCtx, setClockOffset, setTerminal, type ActionCtx } from '../store/ctx';
import { toast } from '../store/ui';
import { saveSnapshot } from '../lib/backup';
import { uid } from '../lib/id';
import { tr } from '../i18n';

export type SyncStatus = 'standalone' | 'connecting' | 'online' | 'offline' | 'unpaired';

export interface DeviceInfo {
  deviceId: string;
  name: string;
  terminal: string;
  ip?: string;
  since: number;
}

interface SyncState {
  status: SyncStatus;
  pending: number;
  serverId?: string;
  devices: DeviceInfo[];
  lastSync?: number;
  clockSkew?: number;
}

export const useSync = create<SyncState>(() => ({ status: 'standalone', pending: 0, devices: [] }));

/** Réglages propres à cet appareil (non partagés) */
export interface DeviceSettings {
  name: string;
  terminal: string;
  /** Adresse du serveur, vide = même adresse que l'application */
  serverUrl: string;
  /** null = réglage général, 0 = jamais (écran de poste) */
  autoLock: number | null;
}

export const useDevice = create<DeviceSettings & { deviceId: string; enabled: boolean }>(() => ({
  deviceId: '',
  enabled: false,
  name: 'Tablette',
  terminal: 'C1',
  serverUrl: '',
  autoLock: null,
}));

interface PendingAction {
  clientSeq: number;
  name: SyncedAction;
  args: unknown[];
  ctx: ActionCtx;
}

interface DeviceRecord extends DeviceSettings {
  deviceId: string;
  enabled: boolean;
  /** Clé remise par le serveur à l'association (jamais affichée) */
  token?: string;
  clientSeq: number;
  serverId?: string;
  pending: PendingAction[];
}

type ServerMsg =
  | { type: 'snapshot'; serverId: string; seq: number; data: Data; ack: number; serverTime: number }
  | { type: 'applied'; seq: number; deviceId: string; clientSeq: number; name: SyncedAction; args: unknown[]; ctx: ActionCtx; error?: string }
  | { type: 'devices'; list: DeviceInfo[] }
  | { type: 'error'; message: string }
  | { type: 'auth-required' }
  | { type: 'notice'; kind: 'success' | 'error' | 'info'; key: string; vars?: (string | number)[] };

const DEVICE_KEY = 'da-device';
const PROBE_INTERVAL = 60000;

let rec: DeviceRecord;
let started = false;
let ws: WebSocket | null = null;
let ready = false;
let lastSeq = 0;
let retry = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let probeTimer: ReturnType<typeof setTimeout> | undefined;
let chain: Promise<void> = Promise.resolve();

/** État confirmé par le serveur, et état de travail pour rejouer les actions en attente */
const confirmed = createStore<AppState>()(createAppState);
const scratch = createStore<AppState>()(createAppState);

function applyTo(store: typeof confirmed, a: { name: SyncedAction; args: unknown[]; ctx: ActionCtx }) {
  const fn = store.getState()[a.name] as (...x: unknown[]) => unknown;
  return runInCtx(a.ctx, () => fn(...a.args));
}

function save() {
  void idbSet(DEVICE_KEY, rec);
  useSync.setState({ pending: rec.pending.length });
}

function httpBase() {
  return (rec.serverUrl || location.origin).replace(/\/+$/, '');
}

function wsUrl() {
  return `${httpBase().replace(/^http/, 'ws')}/sync`;
}

/** Affichage = état confirmé + actions locales pas encore confirmées */
function rebase() {
  if (rec.pending.length === 0) {
    useApp.setState(pickData(confirmed.getState()));
    return;
  }
  scratch.setState(pickData(confirmed.getState()));
  for (const p of rec.pending) {
    try {
      applyTo(scratch, p);
    } catch (e) {
      console.error('Rejeu impossible', p.name, e);
    }
  }
  useApp.setState(pickData(scratch.getState()));
}

function send(msg: unknown) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function hello() {
  send({ type: 'hello', deviceId: rec.deviceId, name: rec.name, terminal: rec.terminal, token: rec.token });
}

function sendAction(p: PendingAction) {
  send({ type: 'action', clientSeq: p.clientSeq, name: p.name, args: p.args, ctx: p.ctx });
}

function onLocalAction(name: SyncedAction, args: unknown[], ctx: ActionCtx) {
  if (!rec?.enabled) return;
  const p: PendingAction = { clientSeq: ++rec.clientSeq, name, args: JSON.parse(JSON.stringify(args)), ctx: JSON.parse(JSON.stringify(ctx)) };
  rec.pending.push(p);
  save();
  if (ready) sendAction(p);
}

async function handle(msg: ServerMsg) {
  switch (msg.type) {
    case 'snapshot': {
      setClockOffset(msg.serverTime - Date.now());
      if (rec.serverId !== msg.serverId) {
        const local = useApp.getState();
        if (local.orders.length > 0 || local.invoices.length > 0) {
          // Première connexion ou autre serveur : copie des données locales avant de prendre celles du serveur
          await saveSnapshot().catch(() => undefined);
          toast('Les données locales de cet appareil ont été sauvegardées (Paramètres › Sauvegarde) avant la synchronisation.', 'info');
        }
        rec.serverId = msg.serverId;
      }
      rec.pending = rec.pending.filter((p) => p.clientSeq > msg.ack);
      rec.clientSeq = Math.max(rec.clientSeq, msg.ack);
      confirmed.setState(msg.data);
      lastSeq = msg.seq;
      ready = true;
      rebase();
      save();
      for (const p of rec.pending) sendAction(p);
      useSync.setState({ status: 'online', serverId: msg.serverId, lastSync: Date.now(), clockSkew: msg.serverTime - Date.now() });
      break;
    }
    case 'applied': {
      if (!ready) return;
      if (msg.seq !== lastSeq + 1) {
        // Message manquant : on redemande l'état complet
        ready = false;
        hello();
        return;
      }
      try {
        applyTo(confirmed, msg);
      } catch (e) {
        console.error('Action serveur non appliquée', msg.name, e);
      }
      lastSeq = msg.seq;
      if (msg.deviceId === rec.deviceId) {
        rec.pending = rec.pending.filter((p) => p.clientSeq > msg.clientSeq);
        if (msg.error) toast(`Refusé par le serveur : ${msg.error}`, 'error');
        save();
      }
      rebase();
      useSync.setState({ lastSync: Date.now() });
      break;
    }
    case 'devices':
      useSync.setState({ devices: msg.list });
      break;
    case 'error':
      toast(`Serveur : ${msg.message}`, 'error');
      break;
    case 'auth-required':
      // Clé absente ou retirée : on attend l'association (les ventes restent en file sur l'appareil)
      useSync.setState({ status: 'unpaired', devices: [] });
      break;
    case 'notice':
      toast(tr(msg.key, msg.vars), msg.kind);
      break;
  }
}

function connect() {
  clearTimeout(retryTimer);
  clearTimeout(probeTimer);
  if (ws) {
    const old = ws;
    ws = null;
    old.close();
  }
  ready = false;
  useSync.setState({ status: useSync.getState().status === 'online' ? 'offline' : 'connecting' });
  let socket: WebSocket;
  try {
    socket = new WebSocket(wsUrl());
  } catch {
    scheduleReconnect();
    return;
  }
  ws = socket;
  socket.onopen = () => {
    retry = 0;
    hello();
  };
  socket.onmessage = (ev) => {
    if (ws !== socket) return;
    chain = chain.then(() => handle(JSON.parse(String(ev.data)) as ServerMsg)).catch((e) => console.error(e));
  };
  socket.onclose = (ev) => {
    if (ws !== socket) return;
    ws = null;
    ready = false;
    if (ev.code === 4401 || useSync.getState().status === 'unpaired') {
      useSync.setState({ status: 'unpaired', devices: [] });
      return; // pas de nouvelle tentative avant l'association
    }
    useSync.setState({ status: 'offline', devices: [] });
    scheduleReconnect();
  };
  socket.onerror = () => socket.close();
}

function scheduleReconnect() {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(connect, Math.min(10000, 1000 * 2 ** retry++));
}

/** Cherche le serveur de synchro ; s'il répond, la synchro est activée sur cet appareil */
export async function probeServer(): Promise<boolean> {
  clearTimeout(probeTimer);
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 2500);
    const res = await fetch(`${httpBase()}/api/info`, { cache: 'no-store', signal: ctrl.signal });
    clearTimeout(t);
    const info = res.ok ? await res.json().catch(() => null) : null;
    if (info?.app === 'da-coffee-server') {
      rec.enabled = true;
      useDevice.setState({ enabled: true });
      save();
      connect();
      return true;
    }
  } catch {
    /* pas de serveur */
  }
  if (!rec.enabled) {
    useSync.setState({ status: 'standalone' });
    probeTimer = setTimeout(probeServer, PROBE_INTERVAL);
  }
  return false;
}

export async function startSync() {
  if (started) return;
  started = true;
  const stored = await idbGet<DeviceRecord>(DEVICE_KEY).catch(() => undefined);
  rec = {
    deviceId: uid('dev'),
    enabled: false,
    clientSeq: 0,
    pending: [],
    name: 'Tablette',
    terminal: 'C1',
    serverUrl: '',
    autoLock: null,
    ...stored,
  };
  setTerminal(rec.terminal);
  useDevice.setState({ deviceId: rec.deviceId, enabled: rec.enabled, name: rec.name, terminal: rec.terminal, serverUrl: rec.serverUrl, autoLock: rec.autoLock });
  setActionListener(onLocalAction);
  save();
  if (rec.enabled) connect();
  else void probeServer();
}

export function updateDevice(patch: Partial<DeviceSettings>) {
  const urlChanged = patch.serverUrl !== undefined && patch.serverUrl !== rec.serverUrl;
  rec = { ...rec, ...patch, terminal: (patch.terminal ?? rec.terminal).toUpperCase() };
  setTerminal(rec.terminal);
  useDevice.setState({ name: rec.name, terminal: rec.terminal, serverUrl: rec.serverUrl, autoLock: rec.autoLock });
  save();
  if (urlChanged) {
    if (rec.enabled) connect();
    else void probeServer();
  } else if (ready) {
    hello();
  }
}

export function reconnect() {
  retry = 0;
  if (rec.enabled) connect();
  else void probeServer();
}

/** Repasse l'appareil en mode autonome (les actions non envoyées restent en attente) */
export function disableSync() {
  rec.enabled = false;
  useDevice.setState({ enabled: false });
  clearTimeout(retryTimer);
  if (ws) {
    const old = ws;
    ws = null;
    old.close();
  }
  ready = false;
  useSync.setState({ status: 'standalone', devices: [] });
  save();
}

/** Associe cette tablette avec le code affiché par le gérant (Réglages › Appareils) */
export async function pairDevice(code: string, name?: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    if (name?.trim()) updateDevice({ name: name.trim() });
    const res = await fetch(`${httpBase()}/api/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: code.trim(), deviceId: rec.deviceId, name: rec.name }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.token) return { ok: false, error: body.error ?? 'Association impossible' };
    rec.token = body.token;
    rec.enabled = true;
    useDevice.setState({ enabled: true });
    save();
    useSync.setState({ status: 'connecting' });
    retry = 0;
    connect();
    return { ok: true };
  } catch {
    return { ok: false, error: 'Serveur injoignable' };
  }
}

/** Appel d'API du serveur avec la clé de l'appareil */
export function apiFetch(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (rec?.token) headers.set('Authorization', `Bearer ${rec.token}`);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  return fetch(`${serverHttpBase() ?? location.origin}${path}`, { cache: 'no-store', ...init, headers });
}

/** Adresse HTTP du serveur de synchro, ou null si l'appareil fonctionne seul */
export function serverHttpBase() {
  return rec?.enabled ? httpBase() : null;
}
