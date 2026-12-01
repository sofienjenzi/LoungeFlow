import { Languages } from 'lucide-react';
import { LANGS, setLang } from '../i18n';
import { useLang } from '../i18n/useLang';

/** Choix de la langue de l'appareil (FR / EN / عربي) */
export function LangSwitch({ compact = false }: { compact?: boolean }) {
  const lang = useLang();
  return (
    <div className="inline-flex items-center gap-1 rounded-xl bg-cream-200/70 p-1" role="group" aria-label="Langue / Language / اللغة">
      {!compact && <Languages size={16} className="mx-1.5 text-ink-soft" />}
      {LANGS.map((l) => (
        <button
          key={l.id}
          onClick={() => setLang(l.id)}
          title={l.label}
          className={`h-9 min-w-10 rounded-lg px-2.5 text-sm font-semibold transition-colors ${
            lang === l.id ? 'bg-surface text-rust-700 shadow-sm' : 'text-ink-soft hover:text-ink'
          }`}
        >
          {compact ? l.short : l.label}
        </button>
      ))}
    </div>
  );
}
