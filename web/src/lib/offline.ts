import { useSyncExternalStore } from 'react';
import { ApiError } from './api';

/**
 * Mode hors ligne (bonus Web) : enregistrement du service worker (public/sw.js), état de la connexion,
 * et effacement des données personnelles gardées sur l'appareil à la déconnexion.
 */
export function registerServiceWorker() {
  // Seulement le site construit (npm run build) : en développement, Vite sert les modules un par un.
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}

const subscribe = (onChange: () => void) => {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
};

/** true quand le navigateur a une connexion. */
export function useOnline() {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
}

/** Échec dû à l'absence de connexion (et pas à un refus du serveur). */
export function isOfflineError(err: unknown) {
  if (!navigator.onLine) return true;
  if (err instanceof TypeError) return true; // fetch : réseau injoignable
  return err instanceof ApiError && err.code === 'offline'; // réponse du service worker
}

export const OUTBOX_PREFIX = 'flowshopper.cart-outbox.';

/** Déconnexion ou effacement : plus aucune donnée personnelle sur l'appareil (cache de l'API, panier en attente). */
export function clearPersonalOfflineData() {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(OUTBOX_PREFIX)) localStorage.removeItem(key);
  } catch {
    // stockage indisponible : rien à effacer
  }
  navigator.serviceWorker?.controller?.postMessage({ type: 'clear-personal-data' });
  if (typeof caches !== 'undefined') void caches.delete('flowshopper-api-v1').catch(() => undefined);
}
