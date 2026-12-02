import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  Bell, BookOpen, CalendarClock, ChartColumn, ChefHat, Coffee, FileClock, Flame, LayoutGrid, Lock, Package, RefreshCw, Settings, Sparkles, Users, Wallet, Wifi, WifiOff,
} from 'lucide-react';
import { useSync } from '../sync/client';
import { LangSwitch } from './LangSwitch';
import { ThemeToggle } from './ThemeToggle';
import { openPairing } from './Pairing';
import { tr } from '../i18n';
import { orderLabel } from '../lib/labels';
import { STATION_LABEL } from '../lib/permissions';
import type { AppNotification, Order, Table } from '../types';

/** Texte d'une notification dans la langue de l'appareil */
function notificationText(n: AppNotification, orders: Order[], tables: Table[]) {
  const o = orders.find((x) => x.id === n.orderId);
  if (!n.items || !o) return n.text;
  const stations = n.stations?.length ? ` (${n.stations.map((s) => STATION_LABEL[s]).join(', ')})` : '';
  return `${tr('{0} : {1} prêt(s)', [orderLabel(o, tables), n.items])}${stations}`;
}
import { useApp, useCurrentUser } from '../store/store';
import { can, ROLE_LABEL, type Perm } from '../lib/permissions';
import { initials, time } from '../lib/format';
import { beep } from '../lib/sound';
import { toast } from '../store/ui';
import { Logo } from './Logo';
import { Badge } from './ui';

/** État de la synchronisation multi-appareils (rien en mode autonome) */
function SyncBadge() {
  const { status, pending, devices } = useSync();
  const navigate = useNavigate();
  const user = useCurrentUser();
  if (status === 'standalone') return null;
  const cfg = {
    online: { cls: 'bg-emerald-100 text-emerald-800', icon: <Wifi size={14} />, text: tr("Synchronisé · {0} appareil{1}", [devices.length, devices.length > 1 ? 's' : '']) },
    connecting: { cls: 'bg-amber-100 text-amber-800', icon: <RefreshCw size={14} className="animate-spin" />, text: tr("Connexion au serveur…") },
    offline: { cls: 'bg-red-100 text-red-700', icon: <WifiOff size={14} />, text: tr("Hors ligne") },
    unpaired: { cls: 'bg-red-100 text-red-700', icon: <Lock size={14} />, text: tr("Tablette non associée") },
  }[status];
  return (
    <button
      onClick={() => (status === 'unpaired' ? openPairing() : can(user, 'settings') && navigate('/parametres'))}
      className={status === 'unpaired' ? 'cursor-pointer' : 'cursor-default'}
    >
      <Badge className={cfg.cls}>
        {cfg.icon} {cfg.text}
        {pending > 0 && tr(" · {0} en attente", [pending])}
      </Badge>
    </button>
  );
}

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  perm: Perm;
  /** Autre droit qui donne aussi accès */
  or?: Perm;
  badge?: number;
  badgeTone?: string;
}

function useClock() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export function Layout({ children }: { children: ReactNode }) {
  const user = useCurrentUser()!;
  const navigate = useNavigate();
  const orders = useApp((s) => s.orders);
  const stockItems = useApp((s) => s.stockItems);
  // Caisse de la personne connectée
  const cashOpen = useApp((s) => s.cashSessions.some((c) => !c.closedAt && (c.ownerId ?? c.openedBy) === s.currentUserId));
  const notifications = useApp((s) => s.notifications);
  const markRead = useApp((s) => s.markNotificationsRead);
  const logout = useApp((s) => s.logout);
  const now = useClock();
  const [bellOpen, setBellOpen] = useState(false);

  const pending = useMemo(() => {
    const count = { bar: 0, cuisine: 0, chicha: 0 };
    for (const o of orders) {
      if (o.status === 'annulee') continue;
      for (const l of o.lines) if (l.status === 'en_attente' || l.status === 'en_preparation' || l.status === 'prete') count[l.station] += 1;
    }
    return count;
  }, [orders]);

  const lowStock = useMemo(() => stockItems.filter((i) => i.qty <= i.alertThreshold).length, [stockItems]);

  const seesAll = can(user, 'orders:all');
  const myNotifs = useMemo(
    () => notifications.filter((n) => !n.read && (seesAll || n.waiterId === user.id)).slice().reverse(),
    [notifications, seesAll, user.id],
  );

  // Signal sonore à l'arrivée d'une notification "commande prête" (y compris depuis un autre appareil)
  const lastSeen = useRef(notifications.reduce((m, n) => Math.max(m, n.at), 0));
  useEffect(() => {
    const fresh = notifications.filter((n) => n.at > lastSeen.current && !n.read && (seesAll || n.waiterId === user.id));
    lastSeen.current = notifications.reduce((m, n) => Math.max(m, n.at), lastSeen.current);
    if (fresh.length && can(user, 'floor')) {
      beep('ready');
      const st = useApp.getState();
      toast(notificationText(fresh[fresh.length - 1], st.orders, st.tables), 'info');
    }
  }, [notifications, seesAll, user]);

  const items: NavItem[] = [
    { to: '/salle', label: tr("Tables"), icon: <LayoutGrid size={22} />, perm: 'floor' },
    { to: '/reservations', label: tr("Réserv."), icon: <CalendarClock size={22} />, perm: 'reservations' },
    { to: '/poste/bar', label: tr("Bar"), icon: <Coffee size={22} />, perm: 'station:bar', badge: pending.bar, badgeTone: 'bg-sky-500' },
    { to: '/poste/cuisine', label: tr("Cuisine"), icon: <ChefHat size={22} />, perm: 'station:cuisine', badge: pending.cuisine, badgeTone: 'bg-amber-500' },
    { to: '/poste/chicha', label: tr("Chicha"), icon: <Flame size={22} />, perm: 'station:chicha', badge: pending.chicha, badgeTone: 'bg-violet-500' },
    { to: '/caisse', label: tr("Caisse"), icon: <Wallet size={22} />, perm: 'cash', or: 'cashout' },
    { to: '/catalogue', label: tr("Catalogue"), icon: <BookOpen size={22} />, perm: 'catalog' },
    { to: '/stock', label: tr("Stock"), icon: <Package size={22} />, perm: 'stock', badge: lowStock, badgeTone: 'bg-red-500' },
    { to: '/personnel', label: tr("Personnel"), icon: <Users size={22} />, perm: 'staff' },
    { to: '/historique', label: tr("Historique"), icon: <FileClock size={22} />, perm: 'history' },
    { to: '/rapports', label: tr("Rapports"), icon: <ChartColumn size={22} />, perm: 'reports' },
    { to: '/previsions', label: tr("Prévisions"), icon: <Sparkles size={22} />, perm: 'reports' },
    { to: '/parametres', label: tr("Réglages"), icon: <Settings size={22} />, perm: 'settings' },
  ];

  return (
    <div className="flex h-full">
      <nav className="no-print flex w-[92px] shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-e border-cream-200 bg-cream-50 py-2">
        <div className="mb-1">
          <Logo size={40} />
        </div>
        {items
          .filter((i) => can(user, i.perm) || (i.or && can(user, i.or)))
          .map((i) => (
            <NavLink
              key={i.to}
              to={i.to}
              className={({ isActive }) =>
                `relative flex w-[76px] flex-col items-center gap-0.5 rounded-xl py-[7px] text-[11px] font-medium transition-colors ${
                  isActive ? 'bg-rust-600 text-white shadow-sm' : 'text-ink-soft hover:bg-cream-200'
                }`
              }
            >
              {i.icon}
              {i.label}
              {!!i.badge && (
                <span className={`absolute top-1 end-2 min-w-5 rounded-full px-1 text-center text-[11px] leading-5 font-semibold text-white ${i.badgeTone}`}>
                  {i.badge}
                </span>
              )}
            </NavLink>
          ))}
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print flex h-16 shrink-0 items-center gap-3 border-b border-cream-200 bg-cream-50/80 px-5 backdrop-blur">
          <div className="hidden font-display text-xl font-bold tracking-wide whitespace-nowrap text-rust-700 xl:block">{tr("DA COFFEE")}</div>
          <div className="text-lg font-medium text-ink-soft tabular-nums xl:ms-2">{time(now)}</div>
          <div className="flex-1" />
          <SyncBadge />
          {can(user, 'cashout') || can(user, 'cash') ? (
            <Badge className={cashOpen ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'}>{cashOpen ? tr("Ma caisse ouverte") : tr("Ma caisse fermée")}</Badge>
          ) : null}
          <LangSwitch compact />
          <ThemeToggle />

          <div className="relative">
            <button
              onClick={() => setBellOpen((v) => !v)}
              className="relative flex h-11 w-11 items-center justify-center rounded-xl hover:bg-cream-200"
              aria-label={tr("Notifications")}
            >
              <Bell size={22} className={myNotifs.length ? 'text-rust-600' : 'text-ink-soft'} />
              {myNotifs.length > 0 && (
                <span className="absolute top-1 end-1 min-w-5 rounded-full bg-rust-600 px-1 text-center text-[11px] leading-5 font-semibold text-white">{myNotifs.length}</span>
              )}
            </button>
            {bellOpen && (
              <div className="absolute top-12 end-0 z-40 w-96 overflow-hidden rounded-2xl border border-cream-200 bg-surface shadow-xl animate-pop">
                <div className="flex items-center justify-between border-b border-cream-200 px-4 py-3">
                  <span className="font-semibold">{tr("Commandes prêtes")}</span>
                  {myNotifs.length > 0 && (
                    <button className="text-sm text-rust-600" onClick={() => markRead(myNotifs.map((n) => n.id))}>
                      {tr("Tout marquer comme lu")}
                    </button>
                  )}
                </div>
                <div className="max-h-96 overflow-y-auto">
                  {myNotifs.length === 0 && <p className="px-4 py-6 text-center text-sm text-ink-soft">{tr("Aucune notification")}</p>}
                  {myNotifs.map((n) => (
                    <button
                      key={n.id}
                      onClick={() => {
                        markRead([n.id]);
                        setBellOpen(false);
                        const o = orders.find((x) => x.id === n.orderId);
                        if (o && o.status === 'ouverte' && can(user, 'floor')) navigate(`/commande/${o.id}`);
                      }}
                      className="flex w-full items-start gap-3 border-b border-cream-100 px-4 py-3 text-start hover:bg-cream-50"
                    >
                      <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                      <span className="flex-1 text-sm">{notificationText(n, orders, useApp.getState().tables)}</span>
                      <span className="text-xs text-ink-soft">{time(n.at)}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 rounded-xl border border-cream-200 bg-surface py-1.5 pe-1.5 ps-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-rust-100 text-sm font-semibold text-rust-700">{initials(user.name)}</span>
            <div className="leading-tight">
              <div className="text-sm font-semibold">{user.name}</div>
              <div className="max-w-28 truncate text-[11px] text-ink-soft">{ROLE_LABEL[user.role]}</div>
            </div>
            <button
              onClick={() => logout()}
              className="ms-1 flex h-10 items-center gap-2 rounded-lg bg-night px-3 text-sm font-medium text-white hover:brightness-110"
              title={tr("Verrouiller la tablette")}
            >
              <Lock size={16} /> {tr("Verrouiller")}
            </button>
          </div>
        </header>
        <main className="print-full min-h-0 flex-1 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}
