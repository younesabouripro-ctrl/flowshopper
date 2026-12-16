import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { STAFF_ROLES } from '../lib/labels';
import { useLive, useLiveStatus } from '../lib/live';
import { AlertsPanel } from './AlertsPanel';
import { FlowView } from './FlowView';
import { RecoView } from './RecoView';
import { SalesView } from './SalesView';
import { VillagerDetailView, VillagersView } from './VillagersView';

const VIEWS = [
  { path: 'ventes', key: 'sales', label: 'Ventes et stock' },
  { path: 'villageois', key: 'villagers', label: 'Données d’un villageois' },
  { path: 'flux', key: 'flow', label: 'Flux de données' },
  { path: 'recommandations', key: 'recommendations', label: 'Recommandations et usage' },
] as const;

/** Mêmes règles que le serveur (server/src/routes/admin.ts), qui vérifie de son côté. */
const ALLOWED: Record<string, string[]> = {
  manager: ['sales', 'villagers', 'flow', 'recommendations'],
  employee: ['sales'],
};

export interface ViewProps {
  /** Change quand on clique sur « Actualiser » : la vue recharge ses données. */
  refresh: number;
  onLoaded(): void;
}

/** Back-office de l'équipe de Nook : quatre vues, chacune réservée aux rôles qui en ont besoin. */
export function BackofficePage() {
  const { account } = useAuth();
  const { pathname } = useLocation();
  const [refresh, setRefresh] = useState(0);
  const [updated, setUpdated] = useState('');
  const liveStatus = useLiveStatus();

  useEffect(() => setUpdated(''), [pathname]);

  // Temps réel : la vue ouverte se recharge quand ses données changent (messages regroupés par le serveur).
  // Une mise à jour en direct n'est annoncée qu'une fois toutes les 30 s, pour ne pas couper la lecture.
  const currentView = VIEWS.find((v) => pathname.startsWith(`/equipe/${v.path}`))?.key;
  const liveRefresh = useRef(false);
  const lastLiveAnnounce = useRef(0);
  useLive('backoffice:updated', (d) => {
    if (currentView && (d.views as string[] | undefined)?.includes(currentView)) {
      liveRefresh.current = true;
      setRefresh((n) => n + 1);
    }
  });
  useLive('resync', () => {
    liveRefresh.current = true;
    setRefresh((n) => n + 1);
  });

  if (account === undefined) return <p aria-live="polite">Chargement…</p>;
  if (!account || account.role !== 'staff') {
    return (
      <div className="empty-state">
        <h1>Back-office</h1>
        <p>{account ? 'Le back-office est réservé à l’équipe de Nook.' : 'Connectez-vous avec un compte de l’équipe de Nook.'}</p>
        {!account && (
          <Link to="/connexion" className="button-link inline">
            Se connecter
          </Link>
        )}
      </div>
    );
  }

  const role = account.staffRole ?? 'manager';
  const views = VIEWS.filter((v) => ALLOWED[role].includes(v.key));
  const onLoaded = () => {
    const time = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    if (!liveRefresh.current) {
      setUpdated(`Données à jour à ${time}.`);
    } else if (Date.now() - lastLiveAnnounce.current > 30_000) {
      lastLiveAnnounce.current = Date.now();
      setUpdated(`Données mises à jour en direct à ${time}.`);
    }
    liveRefresh.current = false;
  };
  const forbidden = (
    <div className="empty-state">
      <h1>Accès réservé</h1>
      <p>Votre rôle ({STAFF_ROLES[role]}) ne donne pas accès à cette vue.</p>
    </div>
  );

  return (
    <div className="bo">
      <div className="bo-bar-top">
        <nav aria-label="Back-office" className="bo-nav">
          <ul>
            {views.map((v) => (
              <li key={v.path}>
                <NavLink to={`/equipe/${v.path}`}>{v.label}</NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="bo-tools">
          <span className="bo-role">
            {account.id}, {STAFF_ROLES[role].toLowerCase()}
          </span>
          <span className={`bo-live bo-live-${liveStatus}`} role="status">
            {liveStatus === 'open' ? 'En direct' : liveStatus === 'connecting' ? 'Connexion…' : 'Hors ligne, reconnexion…'}
          </span>
          <button
            type="button"
            className="button-quiet"
            onClick={() => {
              liveRefresh.current = false;
              setRefresh((n) => n + 1);
            }}
          >
            Actualiser
          </button>
        </div>
      </div>
      <p className="visually-hidden" aria-live="polite">
        {updated}
      </p>
      <AlertsPanel refresh={refresh} />
      <Routes>
        <Route index element={<Navigate to={views[0].path} replace />} />
        <Route path="ventes" element={<SalesView refresh={refresh} onLoaded={onLoaded} />} />
        <Route path="villageois" element={ALLOWED[role].includes('villagers') ? <VillagersView refresh={refresh} onLoaded={onLoaded} /> : forbidden} />
        <Route
          path="villageois/:pseudonym"
          element={ALLOWED[role].includes('villagers') ? <VillagerDetailView refresh={refresh} onLoaded={onLoaded} /> : forbidden}
        />
        <Route path="flux" element={ALLOWED[role].includes('flow') ? <FlowView refresh={refresh} onLoaded={onLoaded} /> : forbidden} />
        <Route
          path="recommandations"
          element={ALLOWED[role].includes('recommendations') ? <RecoView refresh={refresh} onLoaded={onLoaded} /> : forbidden}
        />
        <Route path="*" element={<Navigate to={views[0].path} replace />} />
      </Routes>
    </div>
  );
}

/** Chargement commun des vues : données, erreur, rechargement sur « Actualiser ». */
export function useAdminData<T>(load: (signal: AbortSignal) => Promise<T>, deps: unknown[], refresh: number, onLoaded: () => void) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const ctrl = new AbortController();
    setError('');
    load(ctrl.signal)
      .then((d) => {
        setData(d);
        onLoaded();
      })
      .catch((err: Error) => {
        if (!ctrl.signal.aborted) setError(err.message || 'Chargement impossible.');
      });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, refresh]);
  return { data, error };
}

export function useTitle(title: string) {
  useEffect(() => {
    document.title = `${title} · Back-office · Flowshopper`;
  }, [title]);
}
