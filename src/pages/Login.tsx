import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, CirclePlay, Coffee, LogIn, LogOut, UserCheck } from 'lucide-react';
import { useApp } from '../store/store';
import { toast } from '../store/ui';
import { PinPad } from '../components/PinPad';
import { Button, Segmented } from '../components/ui';
import { homeFor, ROLE_LABEL } from '../lib/permissions';
import { duration, initials, time } from '../lib/format';
import { workedMs } from '../lib/reports';
import { verifyPin } from '../lib/pin';
import { locale } from '../i18n';
import { LangSwitch } from '../components/LangSwitch';
import { ThemeToggle } from '../components/ThemeToggle';
import type { User } from '../types';
import { tr } from '../i18n';

const ROLE_ORDER: User['role'][] = ['serveur', 'barman', 'chicha', 'cuisine', 'gerant', 'admin'];

export default function Login() {
  const users = useApp((s) => s.users);
  const attendance = useApp((s) => s.attendance);
  const login = useApp((s) => s.login);
  const log = useApp((s) => s.log);
  const navigate = useNavigate();
  const [mode, setMode] = useState<'login' | 'clock'>('login');
  const [selected, setSelected] = useState<User | null>(null);
  const [clockUser, setClockUser] = useState<User | null>(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 10000);
    return () => clearInterval(t);
  }, []);

  const active = useMemo(
    () => users.filter((u) => u.active).sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || a.name.localeCompare(b.name)),
    [users],
  );
  const onDuty = (id: string) => attendance.find((a) => a.userId === id && !a.clockOut);
  const presentCount = active.filter((u) => onDuty(u.id)).length;

  const reset = () => {
    setSelected(null);
    setClockUser(null);
    setError('');
  };

  const onPin = (pin: string) => {
    if (!selected) return false;
    // Le PIN est vérifié ici, sur la tablette : seul le résultat est transmis
    const valid = verifyPin(selected, pin);
    if (mode === 'login') {
      if (!valid) {
        log('Connexion refusée', `PIN incorrect pour ${selected.name}`, selected.id);
        setError(tr('Code PIN incorrect'));
        return false;
      }
      login(selected.id);
      if (!onDuty(selected.id)) toast(tr("Pensez à pointer votre arrivée (bouton « Pointer » sur l’écran de verrouillage)."), 'info');
      navigate(homeFor(selected), { replace: true });
      return true;
    }
    if (!valid) {
      setError(tr('Code PIN incorrect'));
      return false;
    }
    setClockUser(selected);
    return true;
  };

  return (
    <div className="flex h-full">
      {/* Panneau marque */}
      <div className="relative hidden w-[38%] flex-col justify-between overflow-hidden bg-rust-600 p-10 text-white lg:flex dark:bg-[#3a1d17]">
        <div className="pointer-events-none absolute -end-24 -bottom-24 h-96 w-96 rounded-full bg-white/10" />
        <div className="pointer-events-none absolute -top-16 -start-16 h-64 w-64 rounded-full bg-black/10" />
        <div className="relative">
          <div className="font-display text-[110px] leading-none font-bold tracking-tighter text-white">{tr("DA")}</div>
          <div className="mt-2 font-display text-2xl tracking-[0.25em]">{tr("COFFEE")}</div>
          <div className="mt-1 text-sm tracking-[0.3em] text-white/70 uppercase">{tr("Café · Restaurant · Lounge")}</div>
        </div>
        <div className="relative">
          <div className="text-6xl font-light tabular-nums">{time(now)}</div>
          <div className="mt-1 text-lg capitalize text-white/80">
            {new Date(now).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' })}
          </div>
          <div className="mt-6 flex items-center gap-2 text-sm text-white/80">
            <UserCheck size={18} /> {presentCount} {tr("employé(s) en service")}
          </div>
          <p className="mt-8 font-display text-xl italic text-white/90">{tr("Votre moment de douceur commence ici")}</p>
        </div>
      </div>

      {/* Zone de connexion */}
      <div className="flex flex-1 flex-col items-center overflow-y-auto px-6 py-8">
        <div className="mb-4 flex w-full items-center justify-end gap-2">
          <LangSwitch />
          <ThemeToggle />
        </div>
        <Segmented
          value={mode}
          onChange={(m) => {
            setMode(m);
            reset();
          }}
          options={[
            { value: 'login', label: <><LogIn size={18} /> {tr("Se connecter")}</> },
            { value: 'clock', label: <><CirclePlay size={18} /> {tr("Pointer arrivée / départ")}</> },
          ]}
        />

        {clockUser ? (
          <ClockPanel user={clockUser} onDone={reset} />
        ) : !selected ? (
          <>
            <h1 className="mt-8 mb-6 font-display text-3xl font-semibold">{mode === 'login' ? tr("Qui êtes-vous ?") : tr("Pointage du personnel")}</h1>
            <div className="grid w-full max-w-3xl grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
              {active.map((u) => {
                const duty = onDuty(u.id);
                return (
                  <button
                    key={u.id}
                    onClick={() => setSelected(u)}
                    className="flex flex-col items-center gap-2 rounded-2xl border border-cream-200 bg-surface p-4 shadow-sm transition active:scale-[0.98] active:bg-cream-100"
                  >
                    <span className="relative flex h-16 w-16 items-center justify-center rounded-full bg-rust-100 text-xl font-semibold text-rust-700">
                      {initials(u.name)}
                      {duty && <span className="absolute end-0 bottom-0 h-4 w-4 rounded-full border-2 border-surface bg-emerald-500" />}
                    </span>
                    <span className="font-semibold">{u.name}</span>
                    <span className="text-xs text-ink-soft">{ROLE_LABEL[u.role]}</span>
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <div className="mt-8 flex w-full max-w-xs flex-col items-center gap-3">
            <button onClick={reset} className="flex items-center gap-2 self-start text-sm text-ink-soft">
              <ArrowLeft size={16} className="rtl:rotate-180" /> {tr("Changer d’employé")}
            </button>
            <span className="flex h-20 w-20 items-center justify-center rounded-full bg-rust-100 text-2xl font-semibold text-rust-700">{initials(selected.name)}</span>
            <div className="text-center">
              <div className="text-xl font-semibold">{selected.name}</div>
              <div className="text-sm text-ink-soft">{mode === 'login' ? tr("Entrez votre code PIN") : tr("Code PIN pour pointer")}</div>
            </div>
            <PinPad
              error={error}
              onComplete={(pin) => {
                setError('');
                return onPin(pin);
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function ClockPanel({ user, onDone }: { user: User; onDone: () => void }) {
  const attendance = useApp((s) => s.attendance);
  const clock = useApp((s) => s.clock);
  const open = attendance.find((a) => a.userId === user.id && !a.clockOut);
  const onBreak = open?.breaks.some((b) => !b.end);

  useEffect(() => {
    const t = setTimeout(onDone, 20000);
    return () => clearTimeout(t);
  }, [onDone, attendance]);

  const act = (a: Parameters<typeof clock>[1]) => {
    const r = clock(user.id, a);
    if (r.ok) {
      toast(tr(r.value));
      onDone();
    } else toast(tr(r.error), 'error');
  };

  return (
    <div className="mt-10 flex w-full max-w-md flex-col items-center gap-5 text-center">
      <span className="flex h-20 w-20 items-center justify-center rounded-full bg-rust-100 text-2xl font-semibold text-rust-700">{initials(user.name)}</span>
      <div>
        <div className="text-2xl font-semibold">{user.name}</div>
        <div className="mt-1 text-ink-soft">
          {open
            ? onBreak
              ? tr("En pause")
              : tr("En service depuis {0} · {1} travaillées", [time(open.clockIn), duration(workedMs(open))])
            : tr("Pas encore pointé")}
        </div>
      </div>
      <div className="grid w-full grid-cols-2 gap-3">
        {!open && (
          <Button size="lg" variant="success" className="col-span-2 h-20 text-lg" icon={<LogIn />} onClick={() => act('in')}>
            {tr("Pointer l’arrivée")}
          </Button>
        )}
        {open && !onBreak && (
          <Button size="lg" className="h-20" icon={<Coffee />} onClick={() => act('break-start')}>
            {tr("Début de pause")}
          </Button>
        )}
        {open && onBreak && (
          <Button size="lg" variant="primary" className="h-20" icon={<CirclePlay />} onClick={() => act('break-end')}>
            {tr("Fin de pause")}
          </Button>
        )}
        {open && (
          <Button size="lg" variant="dark" className="h-20" icon={<LogOut />} onClick={() => act('out')}>
            {tr("Pointer le départ")}
          </Button>
        )}
      </div>
      <Button variant="ghost" onClick={onDone}>
        {tr("Fermer")}
      </Button>
    </div>
  );
}
