import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../lib/theme';
import { tr } from '../i18n';

/** Bouton soleil / lune : bascule l'appareil en mode clair ou sombre */
export function ThemeToggle({ className = '' }: { className?: string }) {
  const { theme, setPref } = useTheme();
  const dark = theme === 'dark';
  const label = dark ? tr('Passer en mode clair') : tr('Passer en mode sombre');
  return (
    <button
      type="button"
      onClick={() => setPref(dark ? 'light' : 'dark')}
      title={label}
      aria-label={label}
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-soft transition-colors hover:bg-cream-200 hover:text-ink ${className}`}
    >
      {dark ? <Sun size={21} /> : <Moon size={21} />}
    </button>
  );
}
