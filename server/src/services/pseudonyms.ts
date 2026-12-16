import { createHmac, randomBytes } from 'node:crypto';
import type { DB } from '../db/database.js';

/**
 * Pseudonymes du back-office (PRIVACY.md §4) : l'équipe de Nook ne voit jamais l'identifiant d'un villageois.
 * Pseudonyme = HMAC-SHA256 de l'identifiant avec une clé secrète tirée au hasard au premier démarrage
 * (gardée dans `meta`, jamais envoyée) : stable d'une visite à l'autre, impossible à retrouver sans la clé.
 */
export function createPseudonymizer(db: DB) {
  let key = (db.prepare("SELECT value FROM meta WHERE key = 'pseudonym_key'").get() as { value: string } | undefined)?.value;
  if (!key) {
    key = randomBytes(32).toString('hex');
    db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('pseudonym_key', ?)").run(key);
    key = (db.prepare("SELECT value FROM meta WHERE key = 'pseudonym_key'").get() as { value: string }).value;
  }
  const secret = key;
  const pseudonym = (villagerId: string) => createHmac('sha256', secret).update(villagerId).digest('hex').slice(0, 8);

  let index: Map<string, string> | null = null;
  const buildIndex = () => {
    const ids = db
      .prepare(
        `SELECT id FROM villagers
         UNION SELECT id FROM accounts WHERE role = 'villager'
         UNION SELECT DISTINCT user_id FROM events WHERE user_id LIKE 'V-%'`,
      )
      .all() as { id: string }[];
    index = new Map(ids.map(({ id }) => [pseudonym(id), id]));
    return index;
  };

  return {
    pseudonym,
    /** Retrouve l'identifiant derrière un pseudonyme (côté serveur seulement), ou null. */
    resolve(code: string): string | null {
      const clean = code.trim().toLowerCase();
      if (!/^[0-9a-f]{8}$/.test(clean)) return null;
      return (index ?? buildIndex()).get(clean) ?? buildIndex().get(clean) ?? null;
    },
  };
}

export type Pseudonymizer = ReturnType<typeof createPseudonymizer>;
