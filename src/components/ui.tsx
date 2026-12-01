import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Delete, X } from 'lucide-react';
import { toMillimes } from '../lib/format';
import { tr } from '../i18n';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success' | 'dark';
type Size = 'sm' | 'md' | 'lg';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-rust-600 text-white hover:brightness-110 active:brightness-95 shadow-sm',
  secondary: 'bg-surface text-ink border border-cream-300 hover:bg-cream-100 active:bg-cream-200',
  ghost: 'bg-transparent text-ink hover:bg-cream-200/70 active:bg-cream-200',
  danger: 'bg-red-600 text-white hover:brightness-110 active:brightness-95',
  success: 'bg-emerald-600 text-white hover:brightness-110 active:brightness-95',
  dark: 'bg-night text-white hover:brightness-110',
};

const SIZES: Record<Size, string> = {
  sm: 'h-10 px-3 text-sm gap-1.5',
  md: 'h-12 px-4 text-[15px] gap-2',
  lg: 'h-14 px-6 text-base gap-2',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  className = '',
  icon,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; icon?: ReactNode }) {
  return (
    <button
      {...rest}
      className={`inline-flex shrink-0 items-center justify-center rounded-xl font-medium transition-colors select-none disabled:pointer-events-none disabled:opacity-40 ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
    >
      {icon}
      {children}
    </button>
  );
}

export function IconButton({ className = '', children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...rest}
      className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-soft hover:bg-cream-200 active:bg-cream-300 disabled:opacity-40 ${className}`}
    >
      {children}
    </button>
  );
}

export function Modal({
  open = true,
  title,
  onClose,
  children,
  footer,
  width = 'max-w-lg',
  bodyClass = 'p-5',
  z = 'z-50',
}: {
  z?: string;
  open?: boolean;
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
  bodyClass?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className={`fixed inset-0 ${z} flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]`} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`flex max-h-[92vh] w-full ${width} flex-col overflow-hidden rounded-2xl bg-cream-50 shadow-2xl animate-pop`}>
        <div className="flex items-center justify-between gap-3 border-b border-cream-200 px-5 py-3">
          <h2 className="font-display text-xl font-semibold text-ink">{title}</h2>
          <IconButton onClick={onClose} aria-label={tr("Fermer")}>
            <X size={22} />
          </IconButton>
        </div>
        <div className={`flex-1 overflow-y-auto ${bodyClass}`}>{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-cream-200 bg-surface/60 px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function Badge({ children, className = 'bg-cream-200 text-ink' }: { children: ReactNode; className?: string }) {
  return <span className={`inline-flex items-center gap-1 rounded-full border border-transparent px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${className}`}>{children}</span>;
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-cream-200 bg-surface shadow-[0_1px_2px_rgba(59,38,32,0.04)] ${className}`}>{children}</div>;
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  className = '',
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode; count?: number }[];
  className?: string;
}) {
  return (
    <div className={`inline-flex flex-wrap gap-1 rounded-xl bg-cream-200/70 p-1 ${className}`}>
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={`flex h-10 items-center gap-2 rounded-lg px-4 text-sm font-medium transition-colors ${
            value === o.value ? 'bg-surface text-rust-700 shadow-sm' : 'text-ink-soft hover:text-ink'
          }`}
        >
          {o.label}
          {o.count !== undefined && o.count > 0 && (
            <span className={`rounded-full px-1.5 text-xs ${value === o.value ? 'bg-rust-100 text-rust-700' : 'bg-cream-300 text-ink-soft'}`}>{o.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, children, hint, className = '' }: { label: string; children: ReactNode; hint?: string; className?: string }) {
  return (
    <label className={`flex flex-col gap-1.5 ${className}`}>
      <span className="text-sm font-medium text-ink-soft">{label}</span>
      {children}
      {hint && <span className="text-xs text-ink-soft/80">{hint}</span>}
    </label>
  );
}

export const inputCls =
  'h-12 w-full rounded-xl border border-cream-300 bg-surface px-3 text-[15px] text-ink outline-none focus:border-rust-500 focus:ring-2 focus:ring-rust-200';

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode }) {
  return (
    <button type="button" onClick={() => onChange(!checked)} className="inline-flex items-center gap-3 text-start">
      <span className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${checked ? 'bg-emerald-500' : 'bg-cream-300'}`}>
        <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${checked ? 'start-[22px]' : 'start-0.5'}`} />
      </span>
      {label && <span className="text-[15px]">{label}</span>}
    </button>
  );
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center text-ink-soft">
      {icon && <div className="mb-1 text-cream-300">{icon}</div>}
      <p className="font-medium text-ink">{title}</p>
      {children && <div className="max-w-sm text-sm">{children}</div>}
    </div>
  );
}

export function Stat({
  label,
  value,
  sub,
  tone = 'default',
  icon,
  className = '',
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: 'default' | 'good' | 'bad' | 'warn';
  icon?: ReactNode;
  className?: string;
}) {
  const toneCls = { default: 'text-ink', good: 'text-emerald-700', bad: 'text-red-700', warn: 'text-amber-700' }[tone];
  return (
    <Card className={`p-5 ${className}`}>
      <div className="flex items-center gap-2.5 text-sm font-medium text-ink-soft">
        {icon && <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rust-50 text-rust-600">{icon}</span>}
        <span className="min-w-0 truncate">{label}</span>
      </div>
      <div className={`mt-3 truncate text-[26px] leading-tight font-semibold tabular-nums ${toneCls}`}>{value}</div>
      {sub && <div className="mt-1 text-sm text-ink-soft">{sub}</div>}
    </Card>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="font-display text-3xl font-semibold text-ink">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-ink-soft">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Pavé numérique pour la saisie de montants en DT (valeur exposée en millimes) */
export function AmountPad({ value, onChange, quick }: { value: number; onChange: (m: number) => void; quick?: number[] }) {
  const [text, setText] = useState(() => (value ? String(value / 1000).replace('.', ',') : ''));
  useEffect(() => {
    const current = toMillimes(parseFloat(text.replace(',', '.')) || 0);
    if (current !== value) setText(value ? String(value / 1000).replace('.', ',') : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const push = (t: string) => {
    setText(t);
    onChange(toMillimes(parseFloat(t.replace(',', '.')) || 0));
  };
  const press = (k: string) => {
    if (k === 'del') return push(text.slice(0, -1));
    if (k === 'C') return push('');
    if (k === ',') return text.includes(',') ? undefined : push((text || '0') + ',');
    const [, dec] = text.split(',');
    if (dec !== undefined && dec.length >= 3) return;
    push(text === '0' ? k : text + k);
  };
  return (
    <div className="flex flex-col gap-2">
      <div dir="ltr" className="flex h-14 items-center justify-end rounded-xl border border-cream-300 bg-surface px-4 text-3xl font-semibold tabular-nums">
        {text || '0'} <span className="ms-2 text-lg text-ink-soft">{tr("DT")}</span>
      </div>
      {quick && quick.length > 0 && (
        <div className="grid grid-cols-4 gap-2">
          {quick.map((q) => (
            <Button key={q} size="sm" onClick={() => push(String(q / 1000).replace('.', ','))}>
              {(q / 1000).toLocaleString('fr-FR')} {tr("DT")}
            </Button>
          ))}
        </div>
      )}
      <div dir="ltr" className="grid grid-cols-3 gap-2">
        {['7', '8', '9', '4', '5', '6', '1', '2', '3', ',', '0', 'del'].map((k) => (
          <button
            key={k}
            onClick={() => press(k)}
            className="flex h-14 items-center justify-center rounded-xl border border-cream-200 bg-surface text-xl font-medium active:bg-cream-200"
          >
            {k === 'del' ? <Delete size={22} /> : k}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Champ numérique simple (quantités, %, etc.) */
export function NumberInput({ value, onChange, step = 1, min, className = '' }: { value: number; onChange: (v: number) => void; step?: number; min?: number; className?: string }) {
  return (
    <input
      type="number"
      inputMode="decimal"
      className={`${inputCls} tabular-nums ${className}`}
      value={Number.isFinite(value) ? value : ''}
      step={step}
      min={min}
      onChange={(e) => onChange(e.target.value === '' ? 0 : Number(e.target.value))}
    />
  );
}

/** Champ montant en DT (valeur en millimes) */
export function MoneyInput({ value, onChange, className = '' }: { value: number; onChange: (m: number) => void; className?: string }) {
  const [text, setText] = useState(String(value / 1000));
  useEffect(() => {
    if (toMillimes(parseFloat(text.replace(',', '.')) || 0) !== value) setText(String(value / 1000));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <div className={`relative ${className}`}>
      <input
        inputMode="decimal"
        className={`${inputCls} pe-12 tabular-nums`}
        value={text}
        onChange={(e) => {
          const t = e.target.value.replace(/[^0-9.,]/g, '');
          setText(t);
          onChange(toMillimes(parseFloat(t.replace(',', '.')) || 0));
        }}
      />
      <span className="pointer-events-none absolute top-1/2 end-3 -translate-y-1/2 text-sm text-ink-soft">{tr("DT")}</span>
    </div>
  );
}

export function Qty({ value, onChange, min = 0, max }: { value: number; onChange: (v: number) => void; min?: number; max?: number }) {
  return (
    <div className="inline-flex items-center rounded-xl border border-cream-300 bg-surface">
      <button className="h-11 w-11 text-xl font-semibold disabled:opacity-30" disabled={value <= min} onClick={() => onChange(value - 1)}>
        −
      </button>
      <span className="w-9 text-center text-lg font-semibold tabular-nums">{value}</span>
      <button className="h-11 w-11 text-xl font-semibold disabled:opacity-30" disabled={max !== undefined && value >= max} onClick={() => onChange(value + 1)}>
        +
      </button>
    </div>
  );
}
