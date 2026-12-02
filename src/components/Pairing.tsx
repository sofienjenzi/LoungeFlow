import { useCallback, useEffect, useState } from 'react';
import { create } from 'zustand';
import { KeyRound, Link2, ShieldCheck, Trash } from 'lucide-react';
import { apiFetch, pairDevice, useDevice, useSync } from '../sync/client';
import { useCurrentUser } from '../store/store';
import { askConfirm, toast } from '../store/ui';
import { Badge, Button, Field, Modal, inputCls } from './ui';
import { dateTime } from '../lib/format';
import { tr } from '../i18n';

const usePairing = create<{ open: boolean }>(() => ({ open: false }));
export const openPairing = () => usePairing.setState({ open: true });

/** Fenêtre d'association : s'ouvre dès que le serveur refuse cette tablette (clé absente ou retirée) */
export function PairingDialog() {
  const status = useSync((s) => s.status);
  const open = usePairing((s) => s.open);
  const deviceName = useDevice((s) => s.name);
  const [name, setName] = useState(deviceName);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (status === 'unpaired') usePairing.setState({ open: true });
    if (status === 'online') usePairing.setState({ open: false });
  }, [status]);
  useEffect(() => setName(deviceName), [deviceName]);

  if (!open) return null;
  const close = () => usePairing.setState({ open: false });
  const submit = async () => {
    setBusy(true);
    setError('');
    const r = await pairDevice(code, name);
    setBusy(false);
    if (!r.ok) return setError(tr(r.error));
    setCode('');
    close();
    toast(tr('Tablette associée : synchronisation en cours'));
  };

  return (
    <Modal
      z="z-[75]"
      title={tr('Associer cette tablette')}
      onClose={close}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {tr('Plus tard')}
          </Button>
          <Button variant="primary" icon={<Link2 size={18} />} disabled={code.length !== 6 || busy} onClick={submit}>
            {busy ? tr('Association…') : tr('Associer')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex gap-3 rounded-2xl bg-rust-50 p-4 text-sm text-ink">
          <ShieldCheck size={22} className="shrink-0 text-rust-600" />
          <p>
            {tr('Pour protéger les ventes et la caisse, chaque tablette doit être associée au serveur une seule fois.')}{' '}
            {tr('Sur le PC de caisse (ou l’appareil d’un responsable) : Réglages › Cet appareil › « Associer une tablette », puis saisissez ici le code affiché.')}
          </p>
        </div>
        <Field label={tr('Nom de cette tablette')} hint={tr('Ex. Tablette salle, Écran cuisine')}>
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={tr('Code d’association (6 chiffres)')}>
          <input
            className={`${inputCls} h-16 text-center text-3xl font-semibold tracking-[0.5em] tabular-nums`}
            dir="ltr"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            onKeyDown={(e) => e.key === 'Enter' && code.length === 6 && submit()}
          />
        </Field>
        {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <p className="text-xs text-ink-soft">{tr('En attendant, la tablette fonctionne seule : ses ventes seront envoyées au serveur après l’association.')}</p>
      </div>
    </Modal>
  );
}

interface Paired {
  id: string;
  name: string;
  pairedAt: number;
  lastSeen?: number;
  lastIp?: string;
  online: boolean;
}

/** Réglages : tablettes associées, nouveau code d'association, retrait d'une tablette perdue */
export function PairedDevices() {
  const user = useCurrentUser();
  const status = useSync((s) => s.status);
  const myId = useDevice((s) => s.deviceId);
  const [list, setList] = useState<Paired[] | null>(null);
  const [code, setCode] = useState<{ code: string; expires: number } | null>(null);
  const [now, setNow] = useState(Date.now());

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/devices');
      setList(res.ok ? (await res.json()).devices : null);
    } catch {
      setList(null);
    }
  }, []);

  useEffect(() => {
    if (status === 'online') void load();
  }, [status, load]);
  useEffect(() => {
    if (!code) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [code]);

  if (status !== 'online' || !user || (user.role !== 'admin' && user.role !== 'gerant')) return null;
  const proof = { userId: user.id, pinHash: user.pinHash };
  const call = async (path: string, body: object) => {
    const res = await apiFetch(path, { method: 'POST', body: JSON.stringify({ ...proof, ...body }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? 'Erreur');
    return data;
  };
  const newCode = async () => {
    try {
      setCode(await call('/api/devices/code', {}));
      setNow(Date.now());
    } catch (e) {
      toast(tr((e as Error).message), 'error');
    }
  };
  const revoke = async (d: Paired) => {
    const ok = await askConfirm({
      title: tr('Retirer « {0} »', [d.name]),
      message: tr('Cette tablette ne pourra plus accéder aux données (par exemple si elle est perdue). Elle devra être associée de nouveau.'),
      danger: true,
    });
    if (!ok) return;
    try {
      await call('/api/devices/revoke', { id: d.id });
      toast(tr('Tablette retirée'));
      void load();
    } catch (e) {
      toast(tr((e as Error).message), 'error');
    }
  };
  const left = code ? Math.max(0, Math.round((code.expires - now) / 1000)) : 0;

  return (
    <div className="mt-5 border-t border-cream-200 pt-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 font-semibold">
            <KeyRound size={18} /> {tr('Tablettes associées')}
          </div>
          <p className="text-sm text-ink-soft">{tr('Seules les tablettes associées accèdent aux données. Retirez une tablette perdue ou remplacée.')}</p>
        </div>
        <Button variant="primary" icon={<Link2 size={18} />} onClick={newCode}>
          {tr('Associer une tablette')}
        </Button>
      </div>
      {code && left > 0 && (
        <div className="mb-4 rounded-2xl bg-rust-50 p-4 text-center">
          <div className="text-sm text-ink-soft">{tr('Sur la nouvelle tablette, saisissez ce code :')}</div>
          <div className="my-2 font-semibold tracking-[0.4em] tabular-nums text-rust-700" style={{ fontSize: 44 }} dir="ltr">
            {code.code}
          </div>
          <div className="text-xs text-ink-soft">
            {tr('Valable encore {0} · une seule utilisation', [`${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`])}
          </div>
        </div>
      )}
      {list === null ? (
        <p className="text-sm text-ink-soft">{tr('Liste indisponible.')}</p>
      ) : list.length === 0 ? (
        <p className="text-sm text-ink-soft">{tr('Aucune tablette associée pour l’instant (le PC du serveur n’en a pas besoin).')}</p>
      ) : (
        <div className="space-y-1.5">
          {list.map((d) => (
            <div key={d.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-cream-200 bg-surface px-3 py-2">
              <span className="flex-1 font-medium">
                {d.name} {d.id === myId && <span className="text-xs text-rust-600">{tr('(cet appareil)')}</span>}
              </span>
              {d.online ? <Badge className="bg-emerald-100 text-emerald-800">{tr('Connectée')}</Badge> : null}
              <span className="text-xs text-ink-soft">
                {tr('Associée le {0}', [dateTime(d.pairedAt)])}
                {d.lastSeen ? ` · ${tr('vue le {0}', [dateTime(d.lastSeen)])}` : ''}
              </span>
              <Button size="sm" variant="ghost" icon={<Trash size={16} />} onClick={() => revoke(d)}>
                {tr('Retirer')}
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
