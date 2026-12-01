import { useState } from 'react';
import { CircleCheck as CheckCircle2, Info, ShieldCheck, CircleX as XCircle } from 'lucide-react';
import { useUI } from '../store/ui';
import { useApp } from '../store/store';
import { Button, Modal, inputCls } from './ui';
import { PinPad } from './PinPad';
import { tr } from '../i18n';

/** Modales globales : motif, validation gérant, confirmation, toasts */
export function Dialogs() {
  const { reason, approval, confirm, toasts } = useUI();
  return (
    <>
      {reason && <ReasonDialog key={reason.title} />}
      {approval && <ApprovalDialog />}
      {confirm && (
        <Modal
          z="z-[70]"
          title={confirm.title}
          onClose={() => confirm.resolve(false)}
          footer={
            <>
              <Button onClick={() => confirm.resolve(false)}>{tr("Annuler")}</Button>
              <Button variant={confirm.danger ? 'danger' : 'primary'} onClick={() => confirm.resolve(true)}>
                {confirm.confirmLabel ?? tr("Confirmer")}
              </Button>
            </>
          }
        >
          <p className="text-[15px] whitespace-pre-line">{confirm.message}</p>
        </Modal>
      )}
      <div className="pointer-events-none fixed end-4 bottom-4 z-[90] flex flex-col items-end gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex max-w-md items-center gap-3 rounded-xl px-4 py-3 text-[15px] text-white shadow-xl animate-pop ${
              t.kind === 'error' ? 'bg-red-600' : t.kind === 'info' ? 'bg-night' : 'bg-emerald-600'
            }`}
          >
            {t.kind === 'error' ? <XCircle size={20} /> : t.kind === 'info' ? <Info size={20} /> : <CheckCircle2 size={20} />}
            {t.text}
          </div>
        ))}
      </div>
    </>
  );
}

function ReasonDialog() {
  const req = useUI((s) => s.reason)!;
  const [text, setText] = useState('');
  const submit = () => text.trim() && req.resolve(text.trim());
  return (
    <Modal
      z="z-[70]"
      title={req.title}
      onClose={() => req.resolve(null)}
      footer={
        <>
          <Button onClick={() => req.resolve(null)}>{tr("Annuler")}</Button>
          <Button variant="primary" disabled={!text.trim()} onClick={submit}>
            {tr("Valider")}
          </Button>
        </>
      }
    >
      {req.message && <p className="mb-3 text-sm text-ink-soft">{req.message}</p>}
      {req.options && (
        <div className="mb-3 flex flex-wrap gap-2">
          {req.options.map((o) => (
            <button
              key={o}
              onClick={() => setText(o)}
              className={`rounded-full border px-4 py-2 text-sm ${text === o ? 'border-rust-600 bg-rust-50 text-rust-700' : 'border-cream-300 bg-surface'}`}
            >
              {o}
            </button>
          ))}
        </div>
      )}
      <input
        autoFocus
        className={inputCls}
        placeholder={req.placeholder ?? tr("Motif obligatoire")}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && submit()}
      />
    </Modal>
  );
}

function ApprovalDialog() {
  const req = useUI((s) => s.approval)!;
  const verify = useApp((s) => s.verifyManagerPin);
  const [error, setError] = useState('');
  return (
    <Modal z="z-[80]" title={tr("Autorisation requise")} onClose={() => req.resolve(null)} width="max-w-sm">
      <div className="flex flex-col items-center gap-2 text-center">
        <ShieldCheck className="text-rust-600" size={36} />
        <p className="font-medium">{req.title}</p>
        <p className="text-sm text-ink-soft">{tr("Code PIN d’un gérant ou de l’administrateur")}</p>
        <PinPad
          error={error}
          onComplete={(pin) => {
            const u = verify(pin);
            if (!u) {
              setError(tr('Code non autorisé'));
              return false;
            }
            req.resolve(u);
          }}
        />
      </div>
    </Modal>
  );
}
