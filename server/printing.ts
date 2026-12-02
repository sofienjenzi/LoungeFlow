/**
 * Impression directe des bons de préparation, sans fenêtre d'impression.
 *
 * Dès qu'une commande est envoyée (quelle que soit la tablette), le serveur imprime le bon de chaque poste
 * (bar, cuisine, chicha) sur l'imprimante choisie pour ce poste :
 *  - imprimante thermique réseau (ESC/POS, port 9100) : fonctionne partout, y compris avec Docker ;
 *  - imprimante installée sur le PC (application Windows) : impression silencieuse via Electron.
 * Réglages : server-data/printers.json (Réglages › Imprimantes des postes) ; largeur du papier : Réglages › Impression.
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { Data } from '../src/store/core';
import type { Order, OrderLine, Station } from '../src/types';
import { renderEscPos, renderHtml, type TicketDoc } from './ticket-doc';

export type PrinterTarget =
  | { kind: 'none' }
  | { kind: 'network'; host: string; port: number; encoding: 'pc850' | 'ascii' }
  | { kind: 'system'; name: string };

export interface PrintConfig {
  stations: Record<Station, PrinterTarget>;
}
type Paper = 58 | 80;
type TicketData = Pick<Data, 'tables' | 'users' | 'settings'>;

/** Pont fourni par l'application Windows (desktop/main.cjs) pour imprimer sans fenêtre */
interface DesktopBridge {
  listPrinters(): Promise<{ name: string; label: string; isDefault: boolean }[]>;
  printHtml(html: string, deviceName: string, widthMm: number): Promise<void>;
}
const desktop = () => (globalThis as { daCoffeeDesktop?: DesktopBridge }).daCoffeeDesktop;

export const STATIONS: Station[] = ['bar', 'cuisine', 'chicha'];
const STATION_NAME: Record<Station, string> = { bar: 'BAR', cuisine: 'CUISINE', chicha: 'CHICHA' };
const DEFAULT: PrintConfig = { stations: { bar: { kind: 'none' }, cuisine: { kind: 'none' }, chicha: { kind: 'none' } } };

const time = (ts: number) => new Date(ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

/** Bon de préparation d'un poste (même contenu que le bon imprimé depuis l'application) */
export function prepTicket(d: Pick<Data, 'tables' | 'users'>, order: Order, station: Station, lines: OrderLine[], reprint = false): TicketDoc {
  const table = d.tables.find((t) => t.id === order.tableId);
  const label = order.type === 'emporter' ? `Emporter #${order.number}${order.customerName ? ` · ${order.customerName}` : ''}` : `Table ${table?.label ?? '?'}`;
  const waiter = d.users.find((u) => u.id === order.waiterId)?.name ?? '—';
  const batch = lines[0]?.batch && lines[0].batch > 1 ? ` – envoi ${lines[0].batch}` : '';
  const doc: TicketDoc = [{ kind: 'text', text: STATION_NAME[station], size: 'xl', align: 'center', invert: true }];
  if (reprint) doc.push({ kind: 'text', text: '*** RÉIMPRESSION ***', align: 'center', bold: true });
  doc.push(
    { kind: 'sep' },
    { kind: 'text', text: label, size: 'xl', align: 'center' },
    { kind: 'row', left: `Cmd #${order.number}${batch}`, right: time(lines[0]?.sentAt ?? Date.now()) },
    { kind: 'row', left: `Serveur : ${waiter}`, right: '' },
    { kind: 'sep', char: '=' },
  );
  for (const l of lines) {
    doc.push({ kind: 'text', text: `${l.qty} x ${l.name}`, size: 'large', bold: true });
    if (l.options.length) doc.push({ kind: 'text', text: l.options.map((o) => o.choiceName).join(' · '), indent: 3 });
    if (l.note) doc.push({ kind: 'text', text: `» ${l.note}`, bold: true, indent: 3 });
  }
  doc.push({ kind: 'sep' });
  return doc;
}

function sendToNetwork(host: string, port: number, data: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    socket.setTimeout(6000);
    socket.once('timeout', () => socket.destroy(new Error('imprimante injoignable (délai dépassé)')));
    socket.once('error', (e: NodeJS.ErrnoException) =>
      reject(new Error(e.code === 'ECONNREFUSED' || e.code === 'EHOSTUNREACH' || e.code === 'ETIMEDOUT' ? `imprimante injoignable (${host}:${port})` : e.message)),
    );
    socket.once('connect', () => socket.end(data, () => resolve()));
  });
}

export function createPrinting(dataDir: string, onError: (station: Station, message: string) => void) {
  const file = path.join(dataDir, 'printers.json');
  let config: PrintConfig = DEFAULT;
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as PrintConfig;
    config = { stations: { ...DEFAULT.stations, ...saved.stations } };
  } catch {
    /* aucune imprimante configurée */
  }
  // Une file par imprimante : deux bons ne se mélangent jamais
  const queues = new Map<string, Promise<void>>();
  const enqueue = (key: string, job: () => Promise<void>) => {
    const next = (queues.get(key) ?? Promise.resolve()).then(job, job);
    queues.set(key, next.catch(() => undefined));
    return next;
  };

  async function print(target: PrinterTarget, doc: TicketDoc, paper: Paper) {
    if (target.kind === 'network') {
      const data = renderEscPos(doc, paper, target.encoding);
      return enqueue(`net:${target.host}:${target.port}`, () => sendToNetwork(target.host, target.port, data));
    }
    if (target.kind === 'system') {
      const bridge = desktop();
      if (!bridge) throw new Error('imprimante Windows disponible seulement avec l’application de bureau');
      return enqueue(`sys:${target.name}`, () => bridge.printHtml(renderHtml(doc, paper), target.name, paper));
    }
  }

  return {
    status: () => ({ config, system: !!desktop() }),
    listSystemPrinters: async () => (desktop() ? await desktop()!.listPrinters() : []),

    configure(input: Partial<PrintConfig>) {
      const stations = { ...config.stations };
      for (const s of STATIONS) {
        const t = input.stations?.[s] as PrinterTarget | undefined;
        if (!t) continue;
        if (t.kind === 'network') {
          if (!/^[\w.-]+$/.test(t.host ?? '')) throw new Error(`Adresse d’imprimante invalide (${STATION_NAME[s]})`);
          stations[s] = { kind: 'network', host: t.host, port: Math.min(65535, Math.max(1, Number(t.port) || 9100)), encoding: t.encoding === 'ascii' ? 'ascii' : 'pc850' };
        } else if (t.kind === 'system') {
          if (!t.name) throw new Error(`Choisissez l’imprimante (${STATION_NAME[s]})`);
          stations[s] = { kind: 'system', name: String(t.name) };
        } else stations[s] = { kind: 'none' };
      }
      config = { stations };
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(config, null, 2));
      fs.renameSync(`${file}.tmp`, file);
      return config;
    },

    /** Bons des postes concernés ; renvoie les postes sans imprimante (le bon reste visible à l'écran du poste) */
    async printPrep(d: TicketData, order: Order, lines: OrderLine[], reprint = false) {
      const paper: Paper = d.settings.paperWidth === 58 ? 58 : 80;
      const unconfigured: Station[] = [];
      const jobs: Promise<void>[] = [];
      for (const station of STATIONS) {
        const mine = lines.filter((l) => l.station === station && l.status !== 'annulee');
        if (!mine.length) continue;
        const target = config.stations[station];
        if (target.kind === 'none') {
          unconfigured.push(station);
          continue;
        }
        jobs.push(
          Promise.resolve(print(target, prepTicket(d, order, station, mine, reprint), paper)).catch((e: Error) => {
            onError(station, e.message);
            throw e;
          }),
        );
      }
      const results = await Promise.allSettled(jobs);
      return { unconfigured, failed: results.filter((r) => r.status === 'rejected').length };
    },

    /** Bon de test d'un poste */
    async test(station: Station, paper: Paper) {
      const target = config.stations[station];
      if (target.kind === 'none') throw new Error('Aucune imprimante pour ce poste');
      await print(target, [
        { kind: 'text', text: STATION_NAME[station], size: 'xl', align: 'center', invert: true },
        { kind: 'sep' },
        { kind: 'text', text: 'Bon de test DA Coffee', size: 'large', bold: true, align: 'center' },
        { kind: 'text', text: `${new Date().toLocaleString('fr-FR')}`, align: 'center' },
        { kind: 'text', text: 'Accents : é è à ç ê ô ù « »', align: 'center' },
        { kind: 'sep' },
      ], paper);
    },
  };
}

export type Printing = ReturnType<typeof createPrinting>;
