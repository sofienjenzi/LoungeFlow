import { useState } from 'react';
import { MonitorSmartphone, RefreshCw, Save, Unplug } from 'lucide-react';
import { askConfirm, toast } from '../store/ui';
import { disableSync, probeServer, reconnect, updateDevice, useDevice, useSync } from '../sync/client';
import { Badge, Button, Card, Field, inputCls } from './ui';
import { openPairing, PairedDevices } from './Pairing';
import { OfflineStatus } from './OfflineStatus';
import { time } from '../lib/format';
import { tr } from '../i18n';

const STATUS = {
  standalone: { get label() { return tr("Autonome (aucun serveur)"); }, cls: 'bg-stone-200 text-stone-700' },
  connecting: { get label() { return tr("Connexion…"); }, cls: 'bg-amber-100 text-amber-800' },
  online: { get label() { return tr("Synchronisé"); }, cls: 'bg-emerald-100 text-emerald-800' },
  offline: { get label() { return tr("Hors ligne – nouvelle tentative en cours"); }, cls: 'bg-red-100 text-red-700' },
  unpaired: { get label() { return tr("Tablette non associée"); }, cls: 'bg-red-100 text-red-700' },
};

/** Réglages propres à cette tablette : nom, caisse, serveur de synchro, verrouillage */
export function DeviceSection() {
  const device = useDevice();
  const sync = useSync();
  const [name, setName] = useState(device.name);
  const [terminal, setTerminal] = useState(device.terminal);
  const [serverUrl, setServerUrl] = useState(device.serverUrl);
  const [autoLock, setAutoLock] = useState<string>(device.autoLock === null ? 'default' : String(device.autoLock));
  const dirty = name !== device.name || terminal !== device.terminal || serverUrl !== device.serverUrl || autoLock !== (device.autoLock === null ? 'default' : String(device.autoLock));
  const st = STATUS[sync.status];
  const skewMin = Math.round(Math.abs(sync.clockSkew ?? 0) / 60000);

  return (
    <Card className="p-5 xl:col-span-2">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 font-semibold">
            <MonitorSmartphone size={18} /> {tr("Cet appareil et synchronisation")}
          </h3>
          <p className="mt-0.5 text-sm text-ink-soft">
            {tr("Réglages propres à cette tablette. Les données (commandes, stock, caisse…) sont partagées par le serveur entre tous les appareils.")}
          </p>
        </div>
        <Badge className={`${st.cls} px-3 py-1 text-sm`}>{st.label}</Badge>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="grid grid-cols-2 gap-4">
          <Field label={tr("Nom de l’appareil")} hint={tr("Ex. Caisse, Tablette salle, Écran cuisine")}>
            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={tr("Code caisse")} hint={tr("Préfixe des tickets (C1-000123)")}>
            <input
              className={inputCls}
              maxLength={4}
              value={terminal}
              onChange={(e) => setTerminal(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
            />
          </Field>
          <Field label={tr("Adresse du serveur")} hint={tr("Vide = même adresse que l’application")} className="col-span-2">
            <input className={inputCls} placeholder={tr("http://192.168.1.10:3000")} value={serverUrl} onChange={(e) => setServerUrl(e.target.value.trim())} />
          </Field>
          <Field label={tr("Verrouillage automatique sur cet appareil")} className="col-span-2">
            <select className={inputCls} value={autoLock} onChange={(e) => setAutoLock(e.target.value)}>
              <option value="default">{tr("Selon le réglage général")}</option>
              <option value="0">{tr("Jamais (écran bar / cuisine / chicha)")}</option>
              <option value="2">{tr("2 minutes")}</option>
              <option value="5">{tr("5 minutes")}</option>
              <option value="15">{tr("15 minutes")}</option>
            </select>
          </Field>
          <div className="col-span-2 flex flex-wrap gap-2">
            <Button
              variant="primary"
              icon={<Save size={18} />}
              disabled={!dirty || !terminal}
              onClick={() => {
                updateDevice({ name: name.trim() || 'Tablette', terminal, serverUrl, autoLock: autoLock === 'default' ? null : Number(autoLock) });
                toast(tr("Réglages de l’appareil enregistrés"));
              }}
            >
              {tr("Enregistrer")}
            </Button>
            <Button
              icon={<RefreshCw size={18} />}
              onClick={async () => {
                if (device.enabled) {
                  reconnect();
                  toast(tr("Reconnexion en cours…"), 'info');
                } else {
                  const found = await probeServer();
                  toast(found ? tr("Serveur trouvé : synchronisation activée") : tr("Aucun serveur trouvé à cette adresse"), found ? 'success' : 'error');
                }
              }}
            >
              {device.enabled ? tr("Reconnecter") : tr("Rechercher le serveur")}
            </Button>
            {device.enabled && (
              <Button
                variant="ghost"
                icon={<Unplug size={18} />}
                onClick={async () => {
                  const ok = await askConfirm({
                    title: tr("Passer en mode autonome"),
                    message:
                      sync.pending > 0
                        ? tr("{0} action(s) n’ont pas encore été envoyées au serveur et ne le seront pas tant que la synchronisation est désactivée.\nContinuer ?", [sync.pending])
                        : tr("Cet appareil ne partagera plus ses données avec les autres. Continuer ?"),
                    danger: sync.pending > 0,
                  });
                  if (ok) disableSync();
                }}
              >
                {tr("Désactiver la synchro")}
              </Button>
            )}
          </div>
        </div>

        <div className="space-y-3 text-sm">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-cream-100 px-3 py-2">
              <div className="text-ink-soft">{tr("Actions en attente d’envoi")}</div>
              <div className={`text-lg font-semibold ${sync.pending ? 'text-amber-700' : ''}`}>{sync.pending}</div>
            </div>
            <div className="rounded-xl bg-cream-100 px-3 py-2">
              <div className="text-ink-soft">{tr("Dernière synchro")}</div>
              <div className="text-lg font-semibold">{sync.lastSync ? time(sync.lastSync) : '—'}</div>
            </div>
          </div>
          <OfflineStatus />
          {skewMin >= 2 && (
            <p className="rounded-xl bg-amber-50 px-3 py-2 text-amber-900">
              {tr("L’horloge de cette tablette est décalée de")} {skewMin} {tr("min par rapport au serveur ; l’heure du serveur est utilisée.")}
            </p>
          )}
          <div>
            <div className="mb-1.5 font-medium text-ink-soft">{tr("Appareils connectés")}</div>
            {sync.devices.length === 0 && <p className="text-ink-soft">{device.enabled ? tr("Aucun pour le moment.") : tr("Synchronisation inactive sur cet appareil.")}</p>}
            <div className="space-y-1.5">
              {sync.devices.map((d) => (
                <div key={d.deviceId} className="flex items-center justify-between rounded-xl border border-cream-200 bg-surface px-3 py-2">
                  <span className="font-medium">
                    {d.name} {d.deviceId === device.deviceId && <span className="text-xs text-rust-600">{tr("(cet appareil)")}</span>}
                  </span>
                  <span className="text-xs text-ink-soft">
                    {tr("Caisse")} {d.terminal} · {d.ip} {tr("· depuis")} {time(d.since)}
                  </span>
                </div>
              ))}
            </div>
          </div>
          {sync.status === 'unpaired' && (
            <Button variant="primary" onClick={openPairing}>
              {tr("Associer cette tablette")}
            </Button>
          )}
          {!device.enabled && (
            <p className="text-xs text-ink-soft">
              {tr("Pour partager les données entre plusieurs tablettes, lancez le serveur (npm start) sur un PC du café, puis ouvrez l’application depuis l’adresse qu’il affiche.")}
            </p>
          )}
        </div>
      </div>
      <PairedDevices />
    </Card>
  );
}
