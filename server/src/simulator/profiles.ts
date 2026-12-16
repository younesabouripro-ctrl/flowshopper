/**
 * Profils du simulateur de trafic (CONTRACT.md §3, SIMULATOR.md §2). Chaque session tire un profil,
 * un villageois de l'historique (sauf le visiteur) et des consentements, au hasard mais de façon reproductible
 * (graine). Les proportions viennent des profils de conception : beaucoup d'habitués, peu de visiteurs.
 */

export type ProfileName = 'habitue' | 'explorateur' | 'presse' | 'visiteur';

export interface Profile {
  name: ProfileName;
  label: string;
  /** Part des sessions, en % */
  share: number;
  signedIn: boolean;
}

export const PROFILES: Profile[] = [
  { name: 'habitue', label: 'Habitué (Gulliver) : refait ses courses habituelles', share: 35, signedIn: true },
  { name: 'explorateur', label: 'Explorateur : parcourt les rayons, regarde beaucoup de fiches', share: 25, signedIn: true },
  { name: 'presse', label: 'Pressé (Tortimer) : une recherche, un achat, écarte les suggestions', share: 25, signedIn: true },
  { name: 'visiteur', label: 'Visiteur sans compte : regarde les produits populaires', share: 15, signedIn: false },
];

/** Consentements tirés pour une session : 60 % tout accepté, 20 % personnalisation seulement, 20 % tout refusé. */
export const CONSENT_MIX = [
  { share: 60, personalization: true, analytics: true },
  { share: 20, personalization: true, analytics: false },
  { share: 20, personalization: false, analytics: false },
];

/** Recherches (le catalogue est en anglais). */
export const SEARCH_TERMS = ['milk', 'bread', 'cheese', 'apple', 'coffee', 'pasta', 'chicken', 'rice', 'tea', 'juice', 'yogurt', 'eggs', 'banana', 'chocolate', 'soap'];

/** Générateur pseudo-aléatoire à graine (mulberry32) : même graine, même trafic. */
export function createRandom(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  return {
    next,
    int,
    chance: (p: number) => next() < p,
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)],
    weighted: <T extends { share: number }>(list: readonly T[]): T => {
      let r = next() * list.reduce((s, x) => s + x.share, 0);
      for (const x of list) {
        r -= x.share;
        if (r < 0) return x;
      }
      return list[list.length - 1];
    },
    villager: () => `V-${String(int(1, 1000)).padStart(4, '0')}`,
  };
}

export type Random = ReturnType<typeof createRandom>;
