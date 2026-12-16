import type { DB } from '../db/database.js';

/**
 * Consentements RGPD, séparés (sujet, PRIVACY.md §3) :
 * - personnalisation : événements et préférences envoyés au service de recommandation, suggestions personnalisées ;
 * - analytics : événements d'usage (feature_used), gardés sur le site, jamais envoyés au service.
 * Le compte, le panier et la commande ne dépendent d'aucun consentement (exécution du contrat).
 */

/** Version du texte du bandeau. La changer redemande le choix à tout le monde. */
export const CONSENT_VERSION = '2026-12-02';

export type Purpose = 'personalization' | 'analytics';

export interface Consent {
  personalization: boolean;
  analytics: boolean;
  version: string;
  updatedAt: string;
}

/** Consentement nécessaire pour un type d'événement ; null = aucun (exécution de la commande). */
export function purposeOf(type: string): Purpose | null {
  if (type === 'feature_used') return 'analytics';
  if (type === 'order_placed') return null;
  return 'personalization';
}

export class ConsentError extends Error {}

export function createConsentService(db: DB, now: () => Date = () => new Date()) {
  const select = db.prepare('SELECT personalization, analytics, version, updated_at FROM consents WHERE account_id = ?');
  const upsert = db.prepare(`
    INSERT INTO consents (account_id, personalization, analytics, version, updated_at)
    VALUES (@id, @personalization, @analytics, @version, @at)
    ON CONFLICT(account_id) DO UPDATE SET
      personalization = excluded.personalization, analytics = excluded.analytics,
      version = excluded.version, updated_at = excluded.updated_at
  `);
  // Retrait de la personnalisation : les événements pas encore envoyés au service ne partiront jamais.
  const dropPending = db.prepare(
    "DELETE FROM events WHERE user_id = ? AND forwarded_at IS NULL AND type NOT IN ('feature_used', 'order_placed')",
  );

  function get(accountId: string): Consent | null {
    const row = select.get(accountId) as
      | { personalization: number; analytics: number; version: string; updated_at: string }
      | undefined;
    if (!row) return null;
    return { personalization: row.personalization === 1, analytics: row.analytics === 1, version: row.version, updatedAt: row.updated_at };
  }

  return {
    get,

    /** Choix en vigueur : un choix fait sur une ancienne version du texte ne compte plus. */
    current(accountId: string): Consent | null {
      const c = get(accountId);
      return c && c.version === CONSENT_VERSION ? c : null;
    },

    /** Consentement d'un compte connecté ; pour une session du simulateur, celui du profil simulé. */
    allowsAccount(account: { id: string; simulated?: Record<Purpose, boolean> }, purpose: Purpose): boolean {
      return account.simulated ? account.simulated[purpose] : this.allows(account.id, purpose);
    },

    allows(accountId: string | null | undefined, purpose: Purpose): boolean {
      if (!accountId) return false;
      const c = get(accountId);
      return !!c && c.version === CONSENT_VERSION && c[purpose];
    },

    set(accountId: string, body: unknown): Consent {
      const b = (body ?? {}) as Record<string, unknown>;
      if (typeof b.personalization !== 'boolean' || typeof b.analytics !== 'boolean') {
        throw new ConsentError('personalization et analytics doivent valoir true ou false.');
      }
      const at = now().toISOString();
      db.transaction(() => {
        upsert.run({ id: accountId, personalization: b.personalization ? 1 : 0, analytics: b.analytics ? 1 : 0, version: CONSENT_VERSION, at });
        if (!b.personalization) dropPending.run(accountId);
      })();
      return { personalization: b.personalization, analytics: b.analytics, version: CONSENT_VERSION, updatedAt: at };
    },
  };
}

export type ConsentService = ReturnType<typeof createConsentService>;
