import { useEffect, useState } from 'react';
import { Delete } from 'lucide-react';

export const PIN_LENGTH = 4;

/** Pavé de saisie du code PIN (4 chiffres), validation automatique */
export function PinPad({ onComplete, error, disabled }: { onComplete: (pin: string) => boolean | void; error?: string; disabled?: boolean }) {
  const [pin, setPin] = useState('');
  const [shake, setShake] = useState(false);

  const press = (k: string) => {
    if (disabled) return;
    if (k === 'del') return setPin((p) => p.slice(0, -1));
    if (k === 'C') return setPin('');
    setPin((p) => (p.length >= PIN_LENGTH ? p : p + k));
  };

  useEffect(() => {
    if (pin.length !== PIN_LENGTH) return;
    const res = onComplete(pin);
    if (res === false) {
      setShake(true);
      const t = setTimeout(() => {
        setShake(false);
        setPin('');
      }, 400);
      return () => clearTimeout(t);
    }
    setPin('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('del');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="flex w-full max-w-xs flex-col items-center gap-5">
      <div dir="ltr" className={`flex gap-4 ${shake ? 'animate-shake' : ''}`}>
        {Array.from({ length: PIN_LENGTH }).map((_, i) => (
          <span
            key={i}
            className={`h-4 w-4 rounded-full border-2 transition-colors ${
              shake ? 'border-red-500 bg-red-500' : i < pin.length ? 'border-rust-600 bg-rust-600' : 'border-cream-400'
            }`}
          />
        ))}
      </div>
      <div className="h-5 text-sm text-red-600">{error}</div>
      <div dir="ltr" className="grid w-full grid-cols-3 gap-3">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', 'del'].map((k) => (
          <button
            key={k}
            onClick={() => press(k)}
            disabled={disabled}
            className={`flex h-16 items-center justify-center rounded-2xl text-2xl font-medium transition-colors select-none ${
              k === 'C' || k === 'del' ? 'text-ink-soft active:bg-cream-200' : 'border border-cream-200 bg-surface shadow-sm active:bg-cream-200'
            }`}
          >
            {k === 'del' ? <Delete size={26} /> : k}
          </button>
        ))}
      </div>
    </div>
  );
}
