import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChefHat, CircleCheck, Coffee, Flame, Monitor, Printer, Save, Wifi, type LucideIcon } from 'lucide-react';
import { apiFetch, useSync } from '../sync/client';
import { useCurrentUser } from '../store/store';
import { toast } from '../store/ui';
import { Button, Card, Field, Segmented, inputCls } from './ui';
import { STATION_LABEL } from '../lib/permissions';
import type { Station } from '../types';
import { tr } from '../i18n';

type Target = { kind: 'none' } | { kind: 'network'; host: string; port: number; encoding: 'pc850' | 'ascii' } | { kind: 'system'; name: string };
interface Status {
  config: { stations: Record<Station, Target> };
  system: boolean;
  printers: { name: string; label: string; isDefault: boolean }[];
}

const STATIONS: { id: Station; icon: LucideIcon }[] = [
  { id: 'bar', icon: Coffee },
  { id: 'cuisine', icon: ChefHat },
  { id: 'chicha', icon: Flame },
];

/**
 * Réglages › Imprimantes des postes (admin, appareil connecté au serveur).
 * À l'envoi d'une commande, le serveur imprime le bon de chaque poste sur son imprimante, sans fenêtre.
 */
export function StationPrintersSection() {
  const user = useCurrentUser();
  const online = useSync((s) => s.status === 'online');
  const [status, setStatus] = useState<Status | null>(null);
  const [draft, setDraft] = useState<Record<Station, Target> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/print/status');
      if (!res.ok) return setStatus(null);
      const s = (await res.json()) as Status;
      setStatus(s);
      setDraft(s.config.stations);
    } catch {
      setStatus(null);
    }
  }, []);
  useEffect(() => {
    if (online) void load();
  }, [online, load]);

  const dirty = useMemo(() => !!status && !!draft && JSON.stringify(draft) !== JSON.stringify(status.config.stations), [status, draft]);
  if (!online || !user || user.role !== 'admin' || !status || !draft) return null;

  const proof = { userId: user.id, pinHash: user.pinHash };
  const post = async (route: string, body: object) => {
    const res = await apiFetch(`/api/print/${route}`, { method: 'POST', body: JSON.stringify({ ...proof, ...body }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? 'Erreur');
    return data;
  };
  const setTarget = (st: Station, t: Target) => setDraft({ ...draft, [st]: t });
  const kindOf = (t: Target) => t.kind;

  const save = async () => {
    setBusy('save');
    try {
      await post('config', { stations: draft });
      await load();
      toast(tr('Imprimantes des postes enregistrées'));
    } catch (e) {
      toast(tr((e as Error).message), 'error');
    } finally {
      setBusy(null);
    }
  };
  const test = async (st: Station) => {
    setBusy(st);
    try {
      await post('test', { station: st });
      toast(tr('Bon de test envoyé au poste {0}', [tr(STATION_LABEL[st])]));
    } catch (e) {
      toast(tr((e as Error).message), 'error');
    } finally {
      setBusy(null);
    }
  };

  const kinds = [
    { value: 'none' as const, label: tr('Aucune') },
    ...(status.system ? [{ value: 'system' as const, label: <><Monitor size={15} /> {tr('Imprimante de ce PC')}</> }] : []),
    { value: 'network' as const, label: <><Wifi size={15} /> {tr('Imprimante réseau')}</> },
  ];

  return (
    <Card className="p-5 xl:col-span-2">
      <h3 className="flex items-center gap-2 font-semibold">
        <Printer size={18} /> {tr('Imprimantes des postes')}
      </h3>
      <p className="mt-0.5 mb-4 text-sm text-ink-soft">
        {tr('Dès qu’une commande est envoyée en préparation, son bon s’imprime tout seul au bar, en cuisine ou à la chicha selon la catégorie des articles : aucune fenêtre, aucune confirmation. Sans imprimante, le bon reste affiché sur l’écran du poste.')}
      </p>

      <div className="space-y-3">
        {STATIONS.map(({ id, icon: Icon }) => {
          const t = draft[id];
          const saved = status.config.stations[id];
          return (
            <div key={id} className="rounded-2xl border border-cream-200 p-4">
              <div className="flex flex-wrap items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-rust-50 text-rust-600">
                  <Icon size={20} />
                </span>
                <div className="min-w-24 font-semibold">{tr(STATION_LABEL[id])}</div>
                <Segmented
                  value={kindOf(t)}
                  onChange={(k) =>
                    setTarget(
                      id,
                      k === 'network'
                        ? { kind: 'network', host: saved.kind === 'network' ? saved.host : '', port: saved.kind === 'network' ? saved.port : 9100, encoding: 'pc850' }
                        : k === 'system'
                          ? { kind: 'system', name: saved.kind === 'system' ? saved.name : (status.printers.find((p) => p.isDefault)?.name ?? status.printers[0]?.name ?? '') }
                          : { kind: 'none' },
                    )
                  }
                  options={kinds}
                />
                <div className="ms-auto">
                  <Button size="sm" icon={<Printer size={16} />} disabled={saved.kind === 'none' || dirty || busy !== null} onClick={() => test(id)}>
                    {busy === id ? tr('Envoi…') : tr('Bon de test')}
                  </Button>
                </div>
              </div>

              {t.kind === 'network' && (
                <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_8rem_12rem]">
                  <Field label={tr('Adresse IP de l’imprimante')} hint={tr('Imprimée sur la page de configuration de l’imprimante (appui long sur FEED).')}>
                    <input className={inputCls} dir="ltr" placeholder="192.168.1.50" value={t.host} onChange={(e) => setTarget(id, { ...t, host: e.target.value.trim() })} />
                  </Field>
                  <Field label={tr('Port')}>
                    <input className={inputCls} dir="ltr" inputMode="numeric" value={t.port} onChange={(e) => setTarget(id, { ...t, port: Number(e.target.value.replace(/\D/g, '')) || 0 })} />
                  </Field>
                  <Field label={tr('Accents')}>
                    <select className={inputCls} value={t.encoding} onChange={(e) => setTarget(id, { ...t, encoding: e.target.value as 'pc850' | 'ascii' })}>
                      <option value="pc850">{tr('Standard (é, è, à)')}</option>
                      <option value="ascii">{tr('Sans accents')}</option>
                    </select>
                  </Field>
                </div>
              )}
              {t.kind === 'system' && (
                <div className="mt-3">
                  <Field label={tr('Imprimante installée sur ce PC')}>
                    <select className={inputCls} value={t.name} onChange={(e) => setTarget(id, { kind: 'system', name: e.target.value })}>
                      {status.printers.length === 0 && <option value="">{tr('Aucune imprimante trouvée')}</option>}
                      {status.printers.map((p) => (
                        <option key={p.name} value={p.name}>
                          {p.label}
                          {p.isDefault ? ` (${tr('par défaut')})` : ''}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
              )}
              {t.kind === 'none' && <p className="mt-2 text-sm text-ink-soft">{tr('Pas d’impression : le bon s’affiche sur l’écran du poste.')}</p>}
            </div>
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button variant="primary" icon={<Save size={18} />} disabled={!dirty || busy !== null} onClick={save}>
          {tr('Enregistrer')}
        </Button>
        {!dirty && STATIONS.some((s) => status.config.stations[s.id].kind !== 'none') && (
          <span className="flex items-center gap-1.5 text-sm text-emerald-700">
            <CircleCheck size={16} /> {tr('Impression automatique active')}
          </span>
        )}
        {!status.system && <span className="text-xs text-ink-soft">{tr('Les imprimantes USB du PC sont disponibles avec l’application Windows DA Coffee.')}</span>}
      </div>
    </Card>
  );
}
