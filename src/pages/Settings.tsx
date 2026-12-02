import { useEffect, useState, type ReactNode } from 'react';
import { Download, Moon, Pencil, Plus, Printer, RotateCcw, Save, Sun, SunMoon, Upload } from 'lucide-react';
import { useTheme, type ThemePref } from '../lib/theme';
import { useApp } from '../store/store';
import { askConfirm, toast } from '../store/ui';
import { Badge, Button, Card, Field, IconButton, Modal, NumberInput, PageHeader, Segmented, Toggle, inputCls } from '../components/ui';
import { dateTime } from '../lib/format';
import { ZONE_LABEL } from '../lib/permissions';
import { printHtml } from '../lib/print';
import { downloadBlob } from '../lib/csv';
import { listSnapshots, readSnapshot, saveSnapshot, type SnapshotInfo } from '../lib/backup';
import { uid } from '../lib/id';
import { DeviceSection } from '../components/DeviceSection';
import { MailSection } from '../components/MailSection';
import { ExternalBackupSection } from '../components/ExternalBackupSection';
import { decryptBackup, isEncryptedBackup } from '../lib/backup-crypto';
import { detailTitle } from '../components/ReportDetails';
import { DEFAULT_REPORT_DETAILS, REPORT_DETAIL_KEYS } from '../lib/reports';
import type { Settings, Table, Zone } from '../types';
import { tr } from '../i18n';

const Section = ({ title, desc, children }: { title: string; desc?: string; children: ReactNode }) => (
  <Card className="p-5">
    <h3 className="font-semibold">{title}</h3>
    {desc && <p className="mt-0.5 mb-4 text-sm text-ink-soft">{desc}</p>}
    {!desc && <div className="mb-4" />}
    {children}
  </Card>
);

/** Apparence de cet appareil (chaque tablette garde son choix) */
function AppearanceSection() {
  const { pref, setPref } = useTheme();
  return (
    <Section title={tr('Apparence de cet appareil')} desc={tr('Le mode sombre repose les yeux le soir et dans les salles peu éclairées.')}>
      <Segmented<ThemePref>
        value={pref}
        onChange={setPref}
        options={[
          { value: 'light', label: <><Sun size={16} /> {tr('Clair')}</> },
          { value: 'dark', label: <><Moon size={16} /> {tr('Sombre')}</> },
          { value: 'auto', label: <><SunMoon size={16} /> {tr('Automatique')}</> },
        ]}
      />
      <p className="mt-3 text-xs text-ink-soft">{tr('« Automatique » suit le réglage de la tablette. Le bouton soleil / lune en haut de l’écran change aussi le thème.')}</p>
    </Section>
  );
}

export default function SettingsPage() {
  const settings = useApp((s) => s.settings);
  const categories = useApp((s) => s.categories);
  const update = useApp((s) => s.updateSettings);
  const [s, setS] = useState<Settings>(settings);
  const dirty = JSON.stringify(s) !== JSON.stringify(settings);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((p) => ({ ...p, [k]: v }));

  return (
    <div className="p-6">
      <PageHeader
        title={tr("Paramètres")}
        subtitle={tr("Réservé à l’administrateur")}
        actions={
          <Button
            variant="primary"
            icon={<Save size={18} />}
            disabled={!dirty}
            onClick={() => {
              update(s);
              toast(tr("Paramètres enregistrés"));
            }}
          >
            {tr("Enregistrer")}
          </Button>
        }
      />
      <div className="grid gap-4 xl:grid-cols-2">
        <DeviceSection />
        <AppearanceSection />
        <MailSection />
        <Section title={tr("Établissement")} desc={tr("En-tête des tickets et factures")}>
          <div className="grid grid-cols-2 gap-4">
            <Field label={tr("Nom")} className="col-span-2">
              <input className={inputCls} value={s.name} onChange={(e) => set('name', e.target.value)} />
            </Field>
            <Field label={tr("Adresse")} className="col-span-2">
              <input className={inputCls} value={s.address} onChange={(e) => set('address', e.target.value)} />
            </Field>
            <Field label={tr("Téléphone")}>
              <input className={inputCls} value={s.phone} onChange={(e) => set('phone', e.target.value)} />
            </Field>
            <Field label={tr("Matricule fiscal")}>
              <input className={inputCls} value={s.taxId} onChange={(e) => set('taxId', e.target.value)} />
            </Field>
            <Field label={tr("Message en bas du ticket")} className="col-span-2">
              <input className={inputCls} value={s.footer} onChange={(e) => set('footer', e.target.value)} />
            </Field>
          </div>
        </Section>

        <Section title={tr("Taxes et service")} desc={tr("Les prix du catalogue sont saisis TTC ; la TVA est calculée à partir du TTC.")}>
          <div className="grid grid-cols-2 gap-4">
            <Field label={tr("Taux de TVA (%)")} hint={tr("À vérifier avec votre comptable")}>
              <NumberInput value={s.tvaRate} step={0.5} min={0} onChange={(v) => set('tvaRate', v)} />
            </Field>
            <Field label={tr("Service (%)")} hint={tr("0 = pas de service ajouté")}>
              <NumberInput value={s.servicePercent} step={0.5} min={0} onChange={(v) => set('servicePercent', v)} />
            </Field>
          </div>
        </Section>

        <Section title={tr("Happy hour")} desc={tr("Réduction automatique sur les catégories choisies pendant la plage horaire.")}>
          <Toggle checked={s.happyHour.enabled} onChange={(v) => set('happyHour', { ...s.happyHour, enabled: v })} label={tr("Activer le happy hour")} />
          <div className="mt-4 grid grid-cols-3 gap-4">
            <Field label={tr("Début")}>
              <input type="time" className={inputCls} value={s.happyHour.start} onChange={(e) => set('happyHour', { ...s.happyHour, start: e.target.value })} />
            </Field>
            <Field label={tr("Fin")}>
              <input type="time" className={inputCls} value={s.happyHour.end} onChange={(e) => set('happyHour', { ...s.happyHour, end: e.target.value })} />
            </Field>
            <Field label={tr("Réduction (%)")}>
              <NumberInput value={s.happyHour.percent} min={0} onChange={(v) => set('happyHour', { ...s.happyHour, percent: v })} />
            </Field>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {categories.map((c) => {
              const on = s.happyHour.categoryIds.includes(c.id);
              return (
                <button
                  key={c.id}
                  onClick={() =>
                    set('happyHour', { ...s.happyHour, categoryIds: on ? s.happyHour.categoryIds.filter((x) => x !== c.id) : [...s.happyHour.categoryIds, c.id] })
                  }
                  className={`rounded-full border px-3 py-1.5 text-sm ${on ? 'border-rust-600 bg-rust-50 text-rust-700' : 'border-cream-300 bg-surface'}`}
                >
                  {c.name}
                </button>
              );
            })}
          </div>
        </Section>

        <Section title={tr("Impression")} desc={tr("Imprimante thermique installée sur la tablette / le PC (USB, réseau ou Bluetooth).")}>
          <div className="space-y-4">
            <Field label={tr("Largeur du papier")}>
              <Segmented value={String(s.paperWidth) as '58' | '80'} onChange={(v) => set('paperWidth', Number(v) as 58 | 80)} options={[{ value: '80', label: tr("80 mm") }, { value: '58', label: tr("58 mm") }]} />
            </Field>
            <Toggle checked={s.autoPrintPrep} onChange={(v) => set('autoPrintPrep', v)} label={tr("Imprimer automatiquement les bons bar / cuisine / chicha à l’envoi")} />
            <Toggle checked={s.autoPrintReceipt} onChange={(v) => set('autoPrintReceipt', v)} label={tr("Imprimer automatiquement le ticket client après paiement")} />
            <Button
              icon={<Printer size={18} />}
              onClick={() =>
                printHtml(
                  `<div class="c xl">${s.name}</div><div class="hr"></div><div class="c">Ticket de test</div><div class="c sm">${dateTime(Date.now())}</div><div class="hr"></div><div class="row"><span>1 x Express</span><span>3,500</span></div><div class="hr2"></div><div class="row lg"><span>TOTAL</span><span>3,500 DT</span></div>`,
                  s.paperWidth,
                )
              }
            >
              {tr("Imprimer un ticket test")}
            </Button>
          </div>
        </Section>

        <Section title={tr("Contenu des rapports X et Z")} desc={tr("Détails des ventes proposés par défaut à chaque clôture (modifiables au moment de clôturer), imprimés sur le rapport et envoyés par email.")}>
          <div className="space-y-3">
            {REPORT_DETAIL_KEYS.map((k) => {
              const cur = s.reportDetails ?? DEFAULT_REPORT_DETAILS;
              return <Toggle key={k} checked={!!cur[k]} onChange={(v) => set('reportDetails', { ...cur, [k]: v })} label={detailTitle(k)} />;
            })}
          </div>
        </Section>

        <Section title={tr("Sécurité et pointage")}>
          <div className="grid grid-cols-2 gap-4">
            <Field label={tr("Verrouillage auto (minutes d’inactivité)")} hint={tr("0 = désactivé")}>
              <NumberInput value={s.autoLockMinutes} min={0} onChange={(v) => set('autoLockMinutes', v)} />
            </Field>
            <Field label={tr("Tolérance de retard (minutes)")}>
              <NumberInput value={s.lateGraceMinutes} min={0} onChange={(v) => set('lateGraceMinutes', v)} />
            </Field>
          </div>
          <div className="mt-4 space-y-2">
            <div className="text-sm font-medium text-ink-soft">{tr("Horaires des shifts")}</div>
            {s.shifts.map((sh, i) => (
              <div key={sh.id} className="grid grid-cols-3 gap-2">
                <input className={inputCls} value={sh.label} onChange={(e) => set('shifts', s.shifts.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
                <input type="time" className={inputCls} value={sh.start} onChange={(e) => set('shifts', s.shifts.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))} />
                <input type="time" className={inputCls} value={sh.end} onChange={(e) => set('shifts', s.shifts.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))} />
              </div>
            ))}
          </div>
        </Section>

        <TablesSection />
        <ExternalBackupSection />
        <BackupSection />
      </div>
    </div>
  );
}

function TablesSection() {
  const tables = useApp((s) => s.tables);
  const upsert = useApp((s) => s.upsertTable);
  const remove = useApp((s) => s.deleteTable);
  const [edit, setEdit] = useState<Table | null>(null);
  return (
    <Section title={tr("Plan de salle")} desc={tr("Tables par zone (salle, terrasse, VIP)")}>
      {(['salle', 'terrasse', 'vip'] as Zone[]).map((z) => (
        <div key={z} className="mb-3">
          <div className="mb-1.5 text-xs font-semibold tracking-wider text-ink-soft uppercase">{ZONE_LABEL[z]}</div>
          <div className="flex flex-wrap gap-2">
            {tables
              .filter((t) => t.zone === z)
              .map((t) => (
                <button key={t.id} onClick={() => setEdit(t)} className="rounded-xl border border-cream-300 bg-surface px-3 py-2 text-sm font-medium">
                  {t.label} <span className="text-xs text-ink-soft">· {t.seats}{tr("p")}</span>
                </button>
              ))}
          </div>
        </div>
      ))}
      <Button size="sm" icon={<Plus size={16} />} onClick={() => setEdit({ id: uid('t'), label: '', zone: 'salle', seats: 4 })}>
        {tr("Ajouter une table")}
      </Button>
      {edit && (
        <Modal
          title={tr("Table")}
          onClose={() => setEdit(null)}
          width="max-w-md"
          footer={
            <>
              {tables.some((t) => t.id === edit.id) && (
                <Button
                  variant="danger"
                  onClick={() => {
                    const r = remove(edit.id);
                    if (!r.ok) return toast(tr(r.error), 'error');
                    setEdit(null);
                  }}
                >
                  {tr("Supprimer")}
                </Button>
              )}
              <div className="flex-1" />
              <Button
                variant="primary"
                disabled={!edit.label.trim() || tables.some((t) => t.id !== edit.id && t.label === edit.label.trim())}
                onClick={() => {
                  upsert({ ...edit, label: edit.label.trim() });
                  setEdit(null);
                }}
              >
                {tr("Enregistrer")}
              </Button>
            </>
          }
        >
          <div className="grid grid-cols-2 gap-4">
            <Field label={tr("Nom / numéro")}>
              <input className={inputCls} value={edit.label} onChange={(e) => setEdit({ ...edit, label: e.target.value })} />
            </Field>
            <Field label={tr("Places")}>
              <NumberInput value={edit.seats} min={1} onChange={(v) => setEdit({ ...edit, seats: v })} />
            </Field>
            <Field label={tr("Zone")} className="col-span-2">
              <Segmented value={edit.zone} onChange={(z) => setEdit({ ...edit, zone: z })} options={(['salle', 'terrasse', 'vip'] as Zone[]).map((z) => ({ value: z, label: ZONE_LABEL[z] }))} />
            </Field>
          </div>
        </Modal>
      )}
    </Section>
  );
}

function BackupSection() {
  const exportData = useApp((s) => s.exportData);
  const importData = useApp((s) => s.importData);
  const resetAll = useApp((s) => s.resetAll);
  const [snaps, setSnaps] = useState<SnapshotInfo[]>([]);
  // Sauvegarde externe chiffrée : mot de passe demandé avant la restauration
  const [locked, setLocked] = useState<{ text: string; name: string } | null>(null);
  const [password, setPassword] = useState('');
  const [unlockError, setUnlockError] = useState('');
  const refresh = () => listSnapshots().then(setSnaps).catch(() => setSnaps([]));
  const unlock = async () => {
    if (!locked) return;
    try {
      const json = await decryptBackup(locked.text, password);
      const name = locked.name;
      setLocked(null);
      setPassword('');
      setUnlockError('');
      restore(json, name);
    } catch (e) {
      setUnlockError(tr((e as Error).message));
    }
  };
  useEffect(() => {
    refresh();
  }, []);

  const restore = async (json: string | undefined, label: string) => {
    if (!json) return toast(tr("Sauvegarde introuvable"), 'error');
    if (!(await askConfirm({ title: tr("Restaurer une sauvegarde"), message: tr("Remplacer toutes les données actuelles par la sauvegarde {0} ?", [label]), danger: true, confirmLabel: tr("Restaurer") }))) return;
    const r = importData(json);
    if (!r.ok) return toast(tr(r.error), 'error');
    toast(tr("Sauvegarde restaurée"));
  };

  return (
    <Section title={tr("Sauvegarde et archivage")} desc={tr("Les données sont enregistrées en continu sur la tablette. Une copie automatique est faite à chaque clôture de caisse (14 dernières conservées).")}>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          icon={<Download size={18} />}
          onClick={() => {
            downloadBlob(`sauvegarde-da-coffee-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`, new Blob([exportData()], { type: 'application/json' }));
            toast(tr("Sauvegarde téléchargée"));
          }}
        >
          {tr("Télécharger une sauvegarde")}
        </Button>
        <label className="inline-flex h-12 cursor-pointer items-center gap-2 rounded-xl border border-cream-300 bg-surface px-4 text-[15px] font-medium">
          <Upload size={18} /> {tr("Restaurer un fichier")}
          <input
            type="file"
            accept="application/json,.json,.dacbak"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              const text = await f.text();
              if (isEncryptedBackup(text)) setLocked({ text, name: f.name });
              else restore(text, f.name);
            }}
          />
        </label>
        <Button
          icon={<Save size={18} />}
          onClick={async () => {
            await saveSnapshot();
            refresh();
            toast(tr("Copie locale créée"));
          }}
        >
          {tr("Copie locale maintenant")}
        </Button>
      </div>
      <div className="mt-4 space-y-1.5">
        {snaps.length === 0 && <p className="text-sm text-ink-soft">{tr("Aucune copie locale pour l’instant.")}</p>}
        {snaps.map((sn) => (
          <div key={sn.key} className="flex items-center justify-between rounded-xl bg-cream-100 px-3 py-2 text-sm">
            <span>{tr("Copie du")} {dateTime(sn.at)}</span>
            <IconButton onClick={async () => restore(await readSnapshot(sn.key), `du ${dateTime(sn.at)}`)} aria-label={tr("Restaurer")}>
              <RotateCcw size={18} />
            </IconButton>
          </div>
        ))}
      </div>
      {locked && (
        <Modal
          title={tr('Sauvegarde chiffrée')}
          onClose={() => setLocked(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setLocked(null)}>
                {tr('Annuler')}
              </Button>
              <Button variant="primary" disabled={!password} onClick={unlock}>
                {tr('Déchiffrer et restaurer')}
              </Button>
            </>
          }
        >
          <p className="mb-3 text-sm text-ink-soft">{tr('Saisissez le mot de passe de chiffrement choisi dans « Sauvegarde externe ».')}</p>
          <Field label={tr('Mot de passe de chiffrement')}>
            <input className={inputCls} type="password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && password && unlock()} />
          </Field>
          {unlockError && <p className="mt-2 text-sm text-red-700">{unlockError}</p>}
        </Modal>
      )}
      <div className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4">
        <div className="mb-2 flex items-center gap-2 font-medium text-red-800">
          <Badge className="bg-red-600 text-white">{tr("Danger")}</Badge> {tr("Réinitialiser toutes les données")}
        </div>
        <p className="mb-3 text-sm text-red-800">{tr("Remet le catalogue d’origine et efface commandes, factures, stock, pointages et journal. Téléchargez une sauvegarde avant.")}</p>
        <Button
          variant="danger"
          icon={<Pencil size={16} />}
          onClick={async () => {
            if (!(await askConfirm({ title: tr("Réinitialiser"), message: tr("Toutes les données seront effacées définitivement. Continuer ?"), danger: true, confirmLabel: tr("Tout effacer") }))) return;
            if (!(await askConfirm({ title: tr("Dernière confirmation"), message: tr("Cette action est irréversible."), danger: true, confirmLabel: tr("Oui, réinitialiser") }))) return;
            resetAll();
            toast(tr("Données réinitialisées"), 'info');
          }}
        >
          {tr("Réinitialiser")}
        </Button>
      </div>
    </Section>
  );
}
