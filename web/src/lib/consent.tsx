import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { fetchConsents, saveConsents } from './api';
import { useAuth } from './auth';
import { type ConsentChoice, setTrackingConsent } from './tracking';

/** Même version que le serveur (server/src/services/consents.ts) : la changer redemande le choix. */
export const CONSENT_VERSION = '2026-12-02';
const STORAGE_KEY = 'flowshopper.consent';

export type { ConsentChoice };

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Choix gardé dans le navigateur (visiteur, ou en attendant la réponse du serveur). */
export function readLocalConsent(): ConsentChoice | null {
  try {
    const raw = storage()?.getItem(STORAGE_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw);
    if (c?.version !== CONSENT_VERSION || typeof c.personalization !== 'boolean' || typeof c.analytics !== 'boolean') return null;
    return { personalization: c.personalization, analytics: c.analytics };
  } catch {
    return null;
  }
}

function writeLocalConsent(c: ConsentChoice) {
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify({ ...c, version: CONSENT_VERSION, at: new Date().toISOString() }));
  } catch {
    /* stockage indisponible (navigation privée) : le choix vaut pour cette page seulement */
  }
}

interface ConsentState {
  /** null : pas encore choisi (le bandeau s'affiche, rien n'est envoyé). */
  choice: ConsentChoice | null;
  /** Faux tant qu'on ne sait pas encore si un choix existe (évite d'afficher le bandeau pour rien). */
  ready: boolean;
  decide(choice: ConsentChoice): Promise<void>;
  /** Dernière annonce pour les lecteurs d'écran (« Vos choix sont enregistrés. »). */
  announcement: string;
}

const ConsentContext = createContext<ConsentState | null>(null);

/**
 * Consentements RGPD : personnalisation et statistiques, séparés.
 * Visiteur : le choix reste dans son navigateur. Villageois : il est enregistré sur le serveur ;
 * à la connexion, un choix fait comme visiteur est repris pour le compte s'il n'en a pas encore.
 */
export function ConsentProvider({ children }: { children: ReactNode }) {
  const { account } = useAuth();
  const [choice, setChoice] = useState<ConsentChoice | null>(() => {
    // Appliqué tout de suite : les pages qui enregistrent un événement au premier affichage respectent déjà le choix.
    const local = readLocalConsent();
    setTrackingConsent(local);
    return local;
  });
  const [ready, setReady] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  const apply = useCallback((c: ConsentChoice | null) => {
    setChoice(c);
    setTrackingConsent(c);
  }, []);

  const who = account === undefined ? undefined : (account?.id ?? null);
  useEffect(() => {
    if (who === undefined) return; // on ne sait pas encore qui est connecté
    const local = readLocalConsent();
    if (who === null) {
      apply(local);
      setReady(true);
      return;
    }
    let alive = true;
    setReady(false);
    fetchConsents()
      .then(async (server) => {
        if (!alive) return;
        if (server.decided) {
          const c = { personalization: !!server.personalization, analytics: !!server.analytics };
          writeLocalConsent(c);
          apply(c);
        } else if (local) {
          apply(local);
          await saveConsents(local).catch(() => undefined);
        } else {
          apply(null);
        }
      })
      .catch(() => alive && apply(local))
      .finally(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, [who, apply]);

  const decide = useCallback(
    async (c: ConsentChoice) => {
      if (who) await saveConsents(c); // en cas d'erreur, rien n'est changé et l'appelant affiche le message
      writeLocalConsent(c);
      apply(c);
      setAnnouncement('');
      setTimeout(() => setAnnouncement('Vos choix sont enregistrés.'), 50);
    },
    [who, apply],
  );

  return <ConsentContext.Provider value={{ choice, ready, decide, announcement }}>{children}</ConsentContext.Provider>;
}

export function useConsent(): ConsentState {
  const ctx = useContext(ConsentContext);
  if (!ctx) throw new Error('useConsent doit être utilisé dans <ConsentProvider>');
  return ctx;
}
