import { useCallback, useEffect, useState } from 'react';
import { Mail, MailCheck, Send, Trash } from 'lucide-react';
import { useCurrentUser } from '../store/store';
import { toast } from '../store/ui';
import { apiFetch, serverHttpBase, useDevice } from '../sync/client';
import { Badge, Button, Card, Field, IconButton, NumberInput, Toggle, inputCls } from './ui';
import { dateTime } from '../lib/format';
import { tr } from '../i18n';

interface MailStatus {
  configured: boolean;
  dryRun: boolean;
  smtp: { host: string; port: number; secure: boolean; user: string; from: string; hasPassword: boolean } | null;
  recipients: { email: string; verifiedAt: number }[];
  pending: { email: string; expires: number } | null;
  sendX: boolean;
  sendZ: boolean;
}

const PRESETS = [
  { get label() { return tr("Gmail"); }, host: 'smtp.gmail.com', port: 465, secure: true },
  { get label() { return tr("Outlook / Hotmail"); }, host: 'smtp.office365.com', port: 587, secure: false },
  { get label() { return tr("Yahoo"); }, host: 'smtp.mail.yahoo.com', port: 465, secure: true },
];

/**
 * Rapports X / Z par email : l'admin configure l'envoi et valide chaque adresse avec un code reçu par email.
 * La configuration est stockée sur le serveur de synchronisation (jamais sur les tablettes).
 */
export function MailSection() {
  const user = useCurrentUser()!;
  const enabled = useDevice((s) => s.enabled);
  const base = serverHttpBase();
  // Preuve que la personne connectée est l'administrateur : son identifiant et l'empreinte de son PIN
  const proof = { userId: user.id, pinHash: user.pinHash };
  const [status, setStatus] = useState<MailStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [smtp, setSmtp] = useState({ host: '', port: 465, secure: true, user: '', pass: '', from: '' });
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');

  const apply = useCallback((st: MailStatus) => {
    setStatus(st);
    if (st.smtp) setSmtp((p) => ({ ...p, host: st.smtp!.host, port: st.smtp!.port, secure: st.smtp!.secure, user: st.smtp!.user, from: st.smtp!.from, pass: '' }));
    if (st.pending) setEmail(st.pending.email);
  }, []);

  useEffect(() => {
    if (!base) return;
    apiFetch('/api/mail/status')
      .then((r) => r.json())
      .then(apply)
      .catch(() => setStatus(null));
  }, [base, apply]);

  const call = async (route: string, body: Record<string, unknown>, success?: string) => {
    if (!base) return null;
    setBusy(true);
    try {
      const res = await apiFetch(`/api/mail/${route}`, { method: 'POST', body: JSON.stringify({ ...body, ...proof }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Erreur');
      apply(data);
      if (success) toast(tr(success));
      return data;
    } catch (e) {
      toast(tr((e as Error).message), 'error');
      return null;
    } finally {
      setBusy(false);
    }
  };

  if (user.role !== 'admin') return null;

  return (
    <Card className="p-5 xl:col-span-2">
      <h3 className="flex items-center gap-2 font-semibold">
        <Mail size={18} /> {tr('Rapports X et Z par email')}
      </h3>
      <p className="mt-0.5 mb-4 text-sm text-ink-soft">
        {tr('À chaque clôture de caisse (X) et de journée (Z), le rapport est envoyé aux adresses validées. Seul l’administrateur peut choisir et valider les adresses.')}
      </p>

      {!enabled || !base ? (
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {tr('L’envoi par email passe par le serveur de synchronisation : lancez-le (npm start) et ouvrez l’application depuis son adresse.')}
        </p>
      ) : !status ? (
        <p className="text-sm text-ink-soft">{tr('Connexion au serveur…')}</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Adresses destinataires */}
          <div>
            <div className="mb-2 text-sm font-medium text-ink-soft">{tr('Adresses qui reçoivent les rapports')}</div>
            {status.recipients.length === 0 && <p className="mb-3 text-sm text-ink-soft">{tr('Aucune adresse validée pour l’instant.')}</p>}
            <div className="mb-3 space-y-1.5">
              {status.recipients.map((r) => (
                <div key={r.email} className="flex items-center gap-3 rounded-xl border border-cream-200 bg-surface px-3 py-2">
                  <MailCheck size={18} className="text-emerald-600" />
                  <span className="flex-1 font-medium">{r.email}</span>
                  <span className="text-xs text-ink-soft">{tr('validée le {0}', [dateTime(r.verifiedAt)])}</span>
                  <IconButton disabled={busy} onClick={() => call('remove', { email: r.email }, tr('Adresse retirée'))} aria-label={tr('Retirer')}>
                    <Trash size={16} />
                  </IconButton>
                </div>
              ))}
            </div>
            <Field label={tr('Ajouter une adresse')}>
              <div className="flex gap-2">
                <input className={inputCls} type="email" inputMode="email" placeholder={tr("proprietaire@exemple.com")} value={email} onChange={(e) => setEmail(e.target.value.trim())} />
                <Button disabled={busy || !email || !status.configured} icon={<Send size={16} />} onClick={() => call('verify', { email }, tr('Code envoyé à {0}', [email]))}>
                  {tr('Envoyer le code')}
                </Button>
              </div>
            </Field>
            {status.pending && (
              <div className="mt-3 rounded-xl bg-sky-50 p-3">
                <p className="mb-2 text-sm text-sky-900">{tr('Saisissez le code reçu par {0} (valable 15 minutes).', [status.pending.email])}</p>
                <div className="flex gap-2">
                  <input className={`${inputCls} tracking-[0.4em]`} inputMode="numeric" maxLength={6} placeholder="000000" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
                  <Button
                    variant="primary"
                    disabled={busy || code.length !== 6}
                    onClick={async () => {
                      const r = await call('confirm', { email: status.pending!.email, code }, tr('Adresse validée'));
                      if (r) {
                        setCode('');
                        setEmail('');
                      }
                    }}
                  >
                    {tr('Valider l’adresse')}
                  </Button>
                </div>
              </div>
            )}
            <div className="mt-4 flex flex-wrap gap-4">
              <Toggle checked={status.sendX} onChange={(v) => call('config', { sendX: v })} label={tr('Envoyer les rapports X')} />
              <Toggle checked={status.sendZ} onChange={(v) => call('config', { sendZ: v })} label={tr('Envoyer les rapports Z')} />
            </div>
            <Button className="mt-4" disabled={busy || status.recipients.length === 0 || !status.configured} icon={<Send size={16} />} onClick={() => call('test', {}, tr('Email de test envoyé'))}>
              {tr('Envoyer un email de test')}
            </Button>
          </div>

          {/* Serveur d'envoi */}
          <div>
            <div className="mb-2 flex items-center gap-2 text-sm font-medium text-ink-soft">
              {tr('Compte d’envoi (SMTP)')}
              {status.dryRun ? (
                <Badge className="bg-amber-100 text-amber-800">{tr('Mode test : emails enregistrés sur le serveur')}</Badge>
              ) : status.smtp ? (
                <Badge className="bg-emerald-100 text-emerald-800">{tr('Configuré')}</Badge>
              ) : (
                <Badge className="bg-red-100 text-red-700">{tr('Non configuré')}</Badge>
              )}
            </div>
            <div className="mb-3 flex flex-wrap gap-2">
              {PRESETS.map((p) => (
                <Button key={p.label} size="sm" onClick={() => setSmtp((s) => ({ ...s, host: p.host, port: p.port, secure: p.secure }))}>
                  {p.label}
                </Button>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-3">
              <Field label={tr('Serveur SMTP')} className="col-span-2">
                <input className={inputCls} placeholder={tr("smtp.gmail.com")} value={smtp.host} onChange={(e) => setSmtp({ ...smtp, host: e.target.value })} />
              </Field>
              <Field label={tr('Port')}>
                <NumberInput value={smtp.port} onChange={(v) => setSmtp({ ...smtp, port: v })} />
              </Field>
              <Field label={tr('Identifiant (adresse d’envoi)')} className="col-span-3">
                <input className={inputCls} type="email" value={smtp.user} onChange={(e) => setSmtp({ ...smtp, user: e.target.value.trim() })} />
              </Field>
              <Field
                label={tr('Mot de passe d’application')}
                className="col-span-3"
                hint={status.smtp?.hasPassword ? tr('Laisser vide pour garder le mot de passe enregistré') : tr('Pour Gmail : créez un « mot de passe d’application » dans votre compte Google')}
              >
                <input className={inputCls} type="password" autoComplete="new-password" value={smtp.pass} onChange={(e) => setSmtp({ ...smtp, pass: e.target.value })} />
              </Field>
              <Field label={tr('Nom affiché de l’expéditeur (facultatif)')} className="col-span-3">
                <input className={inputCls} placeholder={tr("DA Coffee <caisse@exemple.com>")} value={smtp.from} onChange={(e) => setSmtp({ ...smtp, from: e.target.value })} />
              </Field>
              <div className="col-span-3">
                <Toggle checked={smtp.secure} onChange={(v) => setSmtp({ ...smtp, secure: v })} label={tr('Connexion sécurisée SSL (port 465)')} />
              </div>
            </div>
            <Button className="mt-4" variant="primary" disabled={busy || !smtp.host} onClick={() => call('config', { smtp }, tr('Compte d’envoi enregistré'))}>
              {tr('Enregistrer le compte d’envoi')}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
