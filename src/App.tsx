import { useEffect, useState, type ReactNode } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useApp, useCurrentUser } from './store/store';
import { can, homeFor, type Perm } from './lib/permissions';
import { Dialogs } from './components/Dialogs';
import { PairingDialog } from './components/Pairing';
import { Layout } from './components/Layout';
import { Logo } from './components/Logo';
import { startSync, useDevice } from './sync/client';
import { applyDocumentLang } from './i18n';
import { useLang } from './i18n/useLang';
import Login from './pages/Login';
import Floor from './pages/Floor';
import OrderPage from './pages/Order';
import StationPage from './pages/Station';
import Reservations from './pages/Reservations';
import Cash from './pages/Cash';
import Catalog from './pages/Catalog';
import Stock from './pages/Stock';
import Staff from './pages/Staff';
import History from './pages/History';
import Reports from './pages/Reports';
import Forecasts from './pages/Forecasts';
import SettingsPage from './pages/Settings';

function Guard({ perm, or, children }: { perm: Perm; or?: Perm; children: ReactNode }) {
  const user = useCurrentUser();
  if (!user) return <Navigate to="/" replace />;
  if (!can(user, perm) && !(or && can(user, or))) return <Navigate to={homeFor(user)} replace />;
  return <>{children}</>;
}

function useHydrated() {
  const [hydrated, setHydrated] = useState(useApp.persist.hasHydrated());
  useEffect(() => {
    const unsub = useApp.persist.onFinishHydration(() => setHydrated(true));
    setHydrated(useApp.persist.hasHydrated());
    return unsub;
  }, []);
  return hydrated;
}

/** Verrouillage automatique après inactivité (tablette partagée) */
function useAutoLock() {
  const general = useApp((s) => s.settings.autoLockMinutes);
  const deviceOverride = useDevice((s) => s.autoLock);
  const minutes = deviceOverride ?? general;
  const logged = useApp((s) => !!s.currentUserId);
  useEffect(() => {
    if (!logged || !minutes) return;
    let timer = window.setTimeout(lock, minutes * 60000);
    function lock() {
      useApp.getState().logout();
    }
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(lock, minutes * 60000);
    };
    const events = ['pointerdown', 'keydown', 'wheel'];
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [minutes, logged]);
}

export default function App() {
  const hydrated = useHydrated();
  const user = useCurrentUser();
  const lang = useLang();
  useAutoLock();
  useEffect(() => {
    if (hydrated) void startSync();
  }, [hydrated]);
  useEffect(() => applyDocumentLang(), [lang]);

  if (!hydrated) {
    return (
      <div className="flex h-full items-center justify-center">
        <Logo size={72} />
      </div>
    );
  }

  return (
    // Changer de langue redessine toute l'interface
    <HashRouter key={lang}>
      {!user ? (
        <Routes>
          <Route path="*" element={<Login />} />
        </Routes>
      ) : (
        <Layout>
          <Routes>
            <Route path="/" element={<Navigate to={homeFor(user)} replace />} />
            <Route path="/salle" element={<Guard perm="floor"><Floor /></Guard>} />
            <Route path="/commande/:orderId" element={<Guard perm="floor"><OrderPage /></Guard>} />
            <Route path="/poste/:station" element={<StationPage />} />
            <Route path="/reservations" element={<Guard perm="reservations"><Reservations /></Guard>} />
            <Route path="/caisse" element={<Guard perm="cash" or="cashout"><Cash /></Guard>} />
            <Route path="/catalogue" element={<Guard perm="catalog"><Catalog /></Guard>} />
            <Route path="/stock" element={<Guard perm="stock"><Stock /></Guard>} />
            <Route path="/personnel" element={<Guard perm="staff"><Staff /></Guard>} />
            <Route path="/historique" element={<Guard perm="history"><History /></Guard>} />
            <Route path="/rapports" element={<Guard perm="reports"><Reports /></Guard>} />
            <Route path="/previsions" element={<Guard perm="reports"><Forecasts /></Guard>} />
            <Route path="/parametres" element={<Guard perm="settings"><SettingsPage /></Guard>} />
            <Route path="*" element={<Navigate to={homeFor(user)} replace />} />
          </Routes>
        </Layout>
      )}
      {/* Après le contenu : les demandes de motif / PIN gérant passent au-dessus des fenêtres de la page */}
      <Dialogs />
      <PairingDialog />
    </HashRouter>
  );
}
