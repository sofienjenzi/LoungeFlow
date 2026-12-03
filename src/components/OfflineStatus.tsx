import { CircleCheck, CloudOff, Copy, LoaderCircle, MonitorCheck, ShieldAlert } from 'lucide-react';
import { copyText, useOffline } from '../lib/offline';
import { toast } from '../store/ui';
import { tr } from '../i18n';

const CHROME_FLAG = 'chrome://flags/#unsafely-treat-insecure-origin-as-secure';

/** Texte à copier (les liens chrome:// ne s'ouvrent pas depuis une page : il faut les coller dans la barre d'adresse) */
function CopyField({ value }: { value: string }) {
  return (
    <div className="mt-1 flex items-center gap-2">
      <input
        readOnly
        value={value}
        onFocus={(e) => e.currentTarget.select()}
        className="min-w-0 flex-1 rounded-lg border border-cream-200 bg-surface px-2 py-1.5 font-mono text-xs text-ink"
      />
      <button
        type="button"
        className="flex shrink-0 items-center gap-1 rounded-lg border border-cream-200 bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-cream-100"
        onClick={async () => toast((await copyText(value)) ? tr("Copié") : tr("Copie impossible : sélectionnez le texte et copiez-le"), 'info')}
      >
        <Copy size={14} /> {tr("Copier")}
      </button>
    </div>
  );
}

/** Mode hors ligne de cet appareil : l'application se recharge-t-elle sans réseau ? */
export function OfflineStatus() {
  const { mode, version, files, error } = useOffline();

  if (mode === 'ready')
    return (
      <div className="flex gap-2.5 rounded-xl bg-emerald-50 px-3 py-2.5 text-emerald-900">
        <CircleCheck size={18} className="mt-0.5 shrink-0" />
        <div>
          <div className="font-medium">{tr("Mode hors ligne prêt")}</div>
          <div>{tr("L’application se recharge même si le serveur ou le Wi-Fi est coupé. Les ventes faites entre-temps partent au serveur dès son retour.")}</div>
          {files ? <div className="mt-0.5 text-xs opacity-75">{tr("{0} fichiers enregistrés sur cet appareil · version {1}", [files, version ?? ''])}</div> : null}
        </div>
      </div>
    );

  if (mode === 'installing')
    return (
      <div className="flex items-center gap-2.5 rounded-xl bg-cream-100 px-3 py-2.5 text-ink-soft">
        <LoaderCircle size={18} className="shrink-0 animate-spin" /> {tr("Préparation du mode hors ligne…")}
      </div>
    );

  if (mode === 'desktop' || mode === 'dev')
    return (
      <div className="flex gap-2.5 rounded-xl bg-cream-100 px-3 py-2.5 text-ink-soft">
        <MonitorCheck size={18} className="mt-0.5 shrink-0" />
        <div>
          {mode === 'desktop'
            ? tr("Mode hors ligne : inutile sur ce PC, le serveur y est intégré. Il s’active sur les tablettes.")
            : tr("Mode hors ligne désactivé en développement (npm run dev).")}
        </div>
      </div>
    );

  if (mode === 'insecure')
    return (
      <div className="flex gap-2.5 rounded-xl bg-amber-50 px-3 py-2.5 text-amber-900">
        <ShieldAlert size={18} className="mt-0.5 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="font-medium">{tr("Mode hors ligne bloqué par le navigateur")}</div>
          <div>{tr("L’application est ouverte par une adresse http : Chrome n’autorise le mode hors ligne qu’après ce réglage, à faire une seule fois sur cette tablette.")}</div>
          <ol className="mt-2 list-decimal space-y-2 ps-5">
            <li>
              {tr("Collez dans la barre d’adresse de Chrome :")}
              <CopyField value={CHROME_FLAG} />
            </li>
            <li>
              {tr("Dans la case, collez l’adresse de l’application, choisissez « Enabled » puis touchez « Relaunch » :")}
              <CopyField value={window.location.origin} />
            </li>
            <li>{tr("Revenez ici : la ligne doit indiquer « Mode hors ligne prêt ».")}</li>
          </ol>
        </div>
      </div>
    );

  return (
    <div className="flex gap-2.5 rounded-xl bg-amber-50 px-3 py-2.5 text-amber-900">
      <CloudOff size={18} className="mt-0.5 shrink-0" />
      <div>
        {mode === 'unsupported'
          ? tr("Ce navigateur ne permet pas le mode hors ligne : utilisez Chrome à jour.")
          : error === 'interrupted'
            ? tr("Préparation du mode hors ligne interrompue : nouvel essai au retour du réseau.")
            : tr("Mode hors ligne indisponible : {0}", [error ?? ''])}
      </div>
    </div>
  );
}
