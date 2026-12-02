import { useCallback, useEffect, useState } from 'react';
import { CircleCheck, CloudUpload, FolderCheck, HardDriveUpload, ShieldCheck, TriangleExclamationPoint } from 'lucide-react';
import { apiFetch, useSync } from '../sync/client';
import { useCurrentUser } from '../store/store';
import { toast } from '../store/ui';
import { Button, Card, Field, Toggle, inputCls } from './ui';
import { dateTime } from '../lib/format';
import { tr } from '../i18n';

interface Status {
  configured: boolean;
  dir: string;
  keep: number;
  intervalHours: number;
  encrypted: boolean;
  running: boolean;
  lastSuccess?: { at: number; file: string; size: number; reason: string };
  lastError?: { at: number; message: string; reason: string };
  suggestions?: string[];
}

/** Exemples de dossiers (dossier synchronisé, clé USB, partage réseau) */
const EXAMPLES = 'C:\\Users\\Caisse\\OneDrive\\Sauvegardes DA Coffee · E:\\Sauvegardes · \\\\NAS\\partage\\DA Coffee';
const mb = (bytes: number) =>
  bytes >= 1e9
    ? `${(bytes / 1e9).toLocaleString(undefined, { maximumFractionDigits: 1 })} ${tr('Go')}`
    : `${(bytes / 1e6).toLocaleString(undefined, { maximumFractionDigits: 1 })} ${tr('Mo')}`;
const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** Réglages › Sauvegarde externe : une copie des données hors du PC (admin, appareil connecté au serveur) */
export function ExternalBackupSection() {
  const user = useCurrentUser();
  const online = useSync((s) => s.status === 'online');
  const [status, setStatus] = useState<Status | null>(null);
  const [dir, setDir] = useState('');
  const [keep, setKeep] = useState(30);
  const [interval, setInterval_] = useState(6);
  const [encrypt, setEncrypt] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [changePwd, setChangePwd] = useState(false);
  const [checked, setChecked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/backup/status');
      if (!res.ok) return setStatus(null);
      const s = (await res.json()) as Status;
      setStatus(s);
      setDir(s.dir);
      setKeep(s.keep);
      setInterval_(s.intervalHours);
      setEncrypt(s.encrypted);
    } catch {
      setStatus(null);
    }
  }, []);
  useEffect(() => {
    if (online) void load();
  }, [online, load]);

  if (!online || !user || user.role !== 'admin' || !status) return null;
  const proof = { userId: user.id, pinHash: user.pinHash };
  const post = async (route: string, body: object) => {
    const res = await apiFetch(`/api/backup/${route}`, { method: 'POST', body: JSON.stringify({ ...proof, ...body }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? 'Erreur');
    return data;
  };

  const failing = !!status.lastError && (!status.lastSuccess || status.lastError.at > status.lastSuccess.at);
  const needPassword = encrypt && (!status.encrypted || changePwd);
  const passwordOk = !needPassword || (password.length >= 8 && password === confirm);
  const dirty = dir !== status.dir || keep !== status.keep || interval !== status.intervalHours || encrypt !== status.encrypted || (needPassword && password.length > 0);

  const test = async () => {
    setBusy(true);
    try {
      const r = await post('test', { dir });
      setChecked(r.freeBytes ? tr('Dossier utilisable · {0} libres', [mb(r.freeBytes)]) : tr('Dossier utilisable'));
    } catch (e) {
      setChecked(null);
      toast(tr((e as Error).message), 'error');
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    setBusy(true);
    try {
      const s = (await post('config', { dir, keep, intervalHours: interval, encrypt, password: needPassword ? password : '' })) as Status;
      setPassword('');
      setConfirm('');
      setChangePwd(false);
      await load();
      const ok = s.lastSuccess && (!s.lastError || s.lastSuccess.at > s.lastError.at);
      if (!s.configured) toast(tr('Sauvegarde externe désactivée'), 'info');
      else if (ok) toast(tr('Sauvegarde externe enregistrée : premier fichier écrit'));
      else toast(tr('Réglage enregistré, mais le premier essai a échoué : {0}', [s.lastError?.message ?? '']), 'error');
    } catch (e) {
      toast(tr((e as Error).message), 'error');
    } finally {
      setBusy(false);
    }
  };
  const runNow = async () => {
    setBusy(true);
    try {
      await post('run', {});
      await load();
      toast(tr('Sauvegarde externe effectuée'));
    } catch (e) {
      await load();
      toast(tr((e as Error).message), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-5 xl:col-span-2">
      <h3 className="flex items-center gap-2 font-semibold">
        <CloudUpload size={18} /> {tr('Sauvegarde externe')}
      </h3>
      <p className="mt-0.5 mb-4 text-sm text-ink-soft">
        {tr('Une copie complète des données est écrite hors de ce PC après chaque clôture de journée (Z) et régulièrement pendant le service. Choisissez un dossier synchronisé (OneDrive, Google Drive), une clé USB ou un NAS.')}
      </p>

      {/* État en un coup d'œil */}
      {!status.configured ? (
        <div className="mb-4 flex gap-3 rounded-2xl bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-200">
          <TriangleExclamationPoint size={20} className="shrink-0" />
          {tr('Aucune sauvegarde hors de ce PC : en cas de panne ou de vol, les données seraient perdues.')}
        </div>
      ) : failing ? (
        <div className="mb-4 flex gap-3 rounded-2xl bg-red-50 p-4 text-sm text-red-800 ring-1 ring-red-200">
          <TriangleExclamationPoint size={20} className="shrink-0" />
          <div>
            <div className="font-semibold">{tr('Dernier essai échoué le {0}', [dateTime(status.lastError!.at)])}</div>
            <div>{tr(status.lastError!.message)}</div>
            {status.lastSuccess && <div className="mt-1 text-xs">{tr('Dernière sauvegarde réussie : {0}', [dateTime(status.lastSuccess.at)])}</div>}
          </div>
        </div>
      ) : status.lastSuccess ? (
        <div className="mb-4 flex gap-3 rounded-2xl bg-emerald-50 p-4 text-sm text-emerald-900 ring-1 ring-emerald-200">
          <CircleCheck size={20} className="shrink-0" />
          <div>
            <div className="font-semibold">{tr('Dernière sauvegarde externe : {0}', [dateTime(status.lastSuccess.at)])}</div>
            <div className="text-xs">
              {fileName(status.lastSuccess.file)} · {mb(status.lastSuccess.size)} · {tr(status.lastSuccess.reason)}
              {status.encrypted ? ` · ${tr('chiffrée')}` : ''}
            </div>
          </div>
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        <Field label={tr('Dossier de sauvegarde')} className="md:col-span-2" hint={tr('Exemples : {0}. Vide = désactivée.', [EXAMPLES])}>
          <div className="flex gap-2">
            <input
              className={inputCls}
              dir="ltr"
              value={dir}
              placeholder={status.suggestions?.[0] ?? 'D:\\Sauvegardes DA Coffee'}
              onChange={(e) => {
                setDir(e.target.value);
                setChecked(null);
              }}
            />
            <Button icon={<FolderCheck size={18} />} disabled={!dir.trim() || busy} onClick={test}>
              {tr('Tester')}
            </Button>
          </div>
        </Field>
        {status.suggestions && status.suggestions.length > 0 && dir !== status.suggestions[0] && (
          <div className="flex flex-wrap items-center gap-2 text-sm md:col-span-2">
            <span className="text-ink-soft">{tr('Trouvé sur ce PC :')}</span>
            {status.suggestions.map((s) => (
              <button key={s} className="rounded-full bg-cream-100 px-3 py-1 text-ink hover:bg-cream-200" dir="ltr" onClick={() => setDir(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        {checked && (
          <p className="flex items-center gap-2 text-sm text-emerald-700 md:col-span-2">
            <CircleCheck size={16} /> {checked}
          </p>
        )}
        <Field label={tr('Fréquence')}>
          <select className={inputCls} value={interval} onChange={(e) => setInterval_(Number(e.target.value))}>
            {[3, 6, 12, 24].map((h) => (
              <option key={h} value={h}>
                {tr('Chaque Z + toutes les {0} h d’activité', [h])}
              </option>
            ))}
          </select>
        </Field>
        <Field label={tr('Fichiers conservés')}>
          <select className={inputCls} value={keep} onChange={(e) => setKeep(Number(e.target.value))}>
            {[7, 14, 30, 60, 90].map((n) => (
              <option key={n} value={n}>
                {tr('Les {0} derniers', [n])}
              </option>
            ))}
          </select>
        </Field>
        <div className="md:col-span-2">
          <Toggle checked={encrypt} onChange={setEncrypt} label={tr('Chiffrer les sauvegardes (recommandé pour un dossier dans le nuage)')} />
        </div>
        {encrypt && needPassword && (
          <>
            <Field label={tr('Mot de passe de chiffrement')} hint={tr('8 caractères au moins')}>
              <input className={inputCls} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <Field label={tr('Confirmer le mot de passe')} hint={password && confirm && password !== confirm ? tr('Les deux mots de passe sont différents') : undefined}>
              <input className={inputCls} type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </Field>
            <p className="flex gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 md:col-span-2">
              <ShieldCheck size={18} className="shrink-0" />
              {tr('Notez ce mot de passe en lieu sûr : il sera demandé pour restaurer, et personne ne pourra le retrouver.')}
            </p>
          </>
        )}
        {encrypt && status.encrypted && !needPassword && (
          <p className="text-sm text-ink-soft md:col-span-2">
            {tr('Les sauvegardes sont chiffrées avec le mot de passe déjà choisi.')}{' '}
            <button className="text-rust-700 underline" onClick={() => setChangePwd(true)}>
              {tr('Changer de mot de passe')}
            </button>
          </p>
        )}
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <Button variant="primary" icon={<HardDriveUpload size={18} />} disabled={!dirty || !passwordOk || busy} onClick={save}>
          {busy ? tr('Sauvegarde…') : tr('Enregistrer et sauvegarder')}
        </Button>
        {status.configured && (
          <Button icon={<CloudUpload size={18} />} disabled={busy || dirty} onClick={runNow}>
            {tr('Sauvegarder maintenant')}
          </Button>
        )}
      </div>
    </Card>
  );
}
