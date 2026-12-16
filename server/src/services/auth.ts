import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { DB } from '../db/database.js';
import { ensureVillagerAccounts } from '../db/seed.js';

export const MAX_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;
export const SESSION_DAYS = 30;

export type Role = 'villager' | 'staff';
/** Rôle dans l'équipe de Nook : le gérant voit tout le back-office, l'employé seulement « Ventes et stock ». */
export type StaffRole = 'manager' | 'employee';

export interface Account {
  id: string;
  role: Role;
  staffRole?: StaffRole;
  /** Session du simulateur de trafic : ses consentements (tirés au hasard), jamais ceux du vrai villageois. */
  simulated?: { personalization: boolean; analytics: boolean };
}

interface AccountRow extends Account {
  staff_role?: StaffRole | null;
  pin_hash: string | null;
  failed_attempts: number;
  locked_until: number | null;
}

/** Erreur prévue, avec un code stable pour le site et un message lisible. */
export class AuthError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** Accepte « V-0042 », « v42 », « V0042 », « s-1 »… et renvoie « V-0042 » / « S-0001 ». */
export function normalizeId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const match = /^\s*([vs])\s*-?\s*(\d{1,4})\s*$/i.exec(raw);
  if (!match) return null;
  return `${match[1].toUpperCase()}-${match[2].padStart(4, '0')}`;
}

// PIN trop faciles à deviner, refusés à la création.
const WEAK_PINS = new Set(['0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '1234', '4321']);

export function checkNewPin(pin: unknown, confirm: unknown): string {
  if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) {
    throw new AuthError(400, 'invalid_pin_format', 'Le code PIN doit contenir exactement 4 chiffres.');
  }
  if (WEAK_PINS.has(pin)) {
    throw new AuthError(400, 'weak_pin', 'Ce code est trop facile à deviner. Choisissez-en un autre.');
  }
  if (confirm !== undefined && confirm !== pin) {
    throw new AuthError(400, 'pin_mismatch', 'Les deux codes ne sont pas identiques.');
  }
  return pin;
}

/** Le PIN n'est jamais stocké en clair : sel aléatoire + empreinte scrypt (inclus dans Node). */
export function hashPin(pin: string): string {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${scryptSync(pin, salt, 32).toString('hex')}`;
}

export function pinMatches(pin: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, 'hex');
  const given = scryptSync(pin, Buffer.from(salt, 'hex'), expected.length);
  return timingSafeEqual(expected, given);
}

export function createAuthService(db: DB, options: { now?: () => number } = {}) {
  const now = options.now ?? Date.now;
  const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

  const findAccount = (id: string) =>
    db.prepare('SELECT id, role, staff_role, pin_hash, failed_attempts, locked_until FROM accounts WHERE id = ?').get(id) as
      | AccountRow
      | undefined;

  const publicAccount = (row: Account & { staff_role?: StaffRole | null }): Account =>
    row.role === 'staff' ? { id: row.id, role: row.role, staffRole: row.staff_role ?? 'manager' } : { id: row.id, role: row.role };

  function openSession(accountId: string) {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = now() + SESSION_DAYS * 86_400_000;
    db.prepare('INSERT INTO sessions (token_hash, account_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
      hashToken(token),
      accountId,
      expiresAt,
      now(),
    );
    return token;
  }

  function requireAccount(rawId: unknown): AccountRow {
    const id = normalizeId(rawId);
    if (!id) throw new AuthError(400, 'invalid_id', 'L’identifiant ressemble à V-0042.');
    const row = findAccount(id);
    if (!row) throw new AuthError(404, 'unknown_account', `Aucun compte ${id}. Vérifiez votre identifiant.`);
    return row;
  }

  return {
    /** Connexion avec identifiant + PIN. */
    login(rawId: unknown, rawPin: unknown) {
      const row = requireAccount(rawId);
      if (!row.pin_hash) {
        throw new AuthError(409, 'pin_not_set', 'Première connexion : choisissez votre code PIN.', { id: row.id });
      }
      if (row.locked_until && row.locked_until > now()) {
        const wait = Math.ceil((row.locked_until - now()) / 60_000);
        throw new AuthError(429, 'locked', `Trop d’erreurs. Réessayez dans ${wait} minute(s).`, {
          retryAfterSeconds: Math.ceil((row.locked_until - now()) / 1000),
        });
      }

      const pin = typeof rawPin === 'string' ? rawPin.trim() : '';
      if (!/^\d{4}$/.test(pin) || !pinMatches(pin, row.pin_hash)) {
        const failed = row.failed_attempts + 1;
        if (failed >= MAX_ATTEMPTS) {
          db.prepare('UPDATE accounts SET failed_attempts = 0, locked_until = ? WHERE id = ?').run(
            now() + LOCK_MINUTES * 60_000,
            row.id,
          );
          throw new AuthError(429, 'locked', `Trop d’erreurs. Compte bloqué ${LOCK_MINUTES} minutes.`, {
            retryAfterSeconds: LOCK_MINUTES * 60,
          });
        }
        db.prepare('UPDATE accounts SET failed_attempts = ? WHERE id = ?').run(failed, row.id);
        throw new AuthError(400, 'invalid_pin', `Code PIN incorrect. Il vous reste ${MAX_ATTEMPTS - failed} essai(s).`, {
          remainingAttempts: MAX_ATTEMPTS - failed,
        });
      }

      db.prepare('UPDATE accounts SET failed_attempts = 0, locked_until = NULL WHERE id = ?').run(row.id);
      return { account: publicAccount(row), token: openSession(row.id) };
    },

    /** Première connexion d'un villageois de l'historique : il choisit son PIN. */
    choosePin(rawId: unknown, rawPin: unknown, rawConfirm: unknown) {
      const row = requireAccount(rawId);
      if (row.pin_hash) throw new AuthError(409, 'pin_already_set', 'Ce compte a déjà un code PIN. Connectez-vous.');
      const pin = checkNewPin(rawPin, rawConfirm);
      db.prepare('UPDATE accounts SET pin_hash = ? WHERE id = ?').run(hashPin(pin), row.id);
      return { account: publicAccount(row), token: openSession(row.id) };
    },

    /** Nouveau villageois : nouvel identifiant, sans historique ni préférence. */
    signup(rawPin: unknown, rawConfirm: unknown) {
      const pin = checkNewPin(rawPin, rawConfirm);
      const created = new Date(now()).toISOString();
      const account = db.transaction(() => {
        const row = db
          // Le plus grand numéro déjà donné, comptes effacés compris (table meta) : un identifiant n'est jamais réutilisé.
          .prepare(
            `SELECT MAX(n) AS n FROM (
               SELECT CAST(SUBSTR(id, 3) AS INTEGER) AS n FROM accounts WHERE id LIKE 'V-%'
               UNION ALL SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'last_villager_number')`,
          )
          .get() as { n: number | null };
        const id = `V-${String((row.n ?? 0) + 1).padStart(4, '0')}`;
        db.prepare("INSERT INTO accounts (id, role, pin_hash, created_at) VALUES (?, 'villager', ?, ?)").run(
          id,
          hashPin(pin),
          created,
        );
        db.prepare(
          "INSERT INTO villagers (id, declared_diets, declared_allergens, favorite_categories) VALUES (?, '[]', '[]', '[]')",
        ).run(id);
        return { id, role: 'villager' as Role };
      })();
      return { account, token: openSession(account.id) };
    },

    /** Compte lié au jeton du cookie, ou null s'il est absent, inconnu ou expiré. */
    /**
     * Session du simulateur de trafic pour un villageois de l'historique (1 heure). Ne touche ni à son code,
     * ni à son panier, ni à ses consentements : ceux de la session sont ceux du profil simulé.
     */
    simulatedSession(villagerId: string, consent: { personalization: boolean; analytics: boolean }): string | null {
      const account = findAccount(villagerId);
      if (!account || account.role !== 'villager') return null;
      const token = randomBytes(32).toString('base64url');
      db.prepare('INSERT INTO sessions (token_hash, account_id, expires_at, created_at, simulated) VALUES (?, ?, ?, ?, ?)').run(
        hashToken(token),
        villagerId,
        now() + 3_600_000,
        now(),
        JSON.stringify({ personalization: consent.personalization, analytics: consent.analytics }),
      );
      return token;
    },

    accountForToken(token: string | undefined): Account | null {
      if (!token) return null;
      const row = db
        .prepare(
          `SELECT a.id, a.role, a.staff_role, s.expires_at, s.simulated FROM sessions s JOIN accounts a ON a.id = s.account_id
           WHERE s.token_hash = ?`,
        )
        .get(hashToken(token)) as (Account & { staff_role: StaffRole | null; expires_at: number; simulated: string | null }) | undefined;
      if (!row || row.expires_at < now()) return null;
      const account = publicAccount(row);
      return row.simulated ? { ...account, simulated: JSON.parse(row.simulated) } : account;
    },

    endSession(token: string | undefined) {
      if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
    },

    /** Comptes de l'équipe de Nook, tirés du .env à chaque démarrage (le .env fait foi). */
    ensureStaffAccounts(staff: { id: string; pin: string; staffRole?: StaffRole }[]) {
      const upsert = db.prepare(
        `INSERT INTO accounts (id, role, staff_role, pin_hash, created_at) VALUES (?, 'staff', ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET role = 'staff', staff_role = excluded.staff_role, pin_hash = excluded.pin_hash`,
      );
      let count = 0;
      for (const { id, pin, staffRole } of staff) {
        if (!/^S-\d{4}$/.test(id) || !/^\d{4}$/.test(pin)) continue;
        upsert.run(id, staffRole ?? 'manager', hashPin(pin), new Date(now()).toISOString());
        count += 1;
      }
      return count;
    },

    ensureVillagerAccounts: () => ensureVillagerAccounts(db, new Date(now())),
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
