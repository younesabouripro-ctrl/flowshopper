import { randomInt } from 'node:crypto';
import type { DB } from '../db/database.js';
import type { LiveHub } from './live.js';

/**
 * Panier partagé (bonus Web) : un villageois partage son panier avec un code ; d'autres villageois le rejoignent
 * et le remplissent avec lui, en direct. Le panier reste celui du créateur : lui seul le paie, la commande est à son nom.
 * Ceux qui rejoignent retrouvent leur propre panier, intact, en quittant le partage.
 */
export const MAX_MEMBERS = 4;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sans 0/O ni 1/I, faciles à confondre

export class SharedCartError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface SharedCartInfo {
  code: string;
  owner: string;
  members: string[];
  role: 'owner' | 'member';
}

export function createSharedCartService(db: DB, opts: { live?: LiveHub; now?: () => Date } = {}) {
  const now = opts.now ?? (() => new Date());
  const ownerRow = db.prepare('SELECT owner_id FROM shared_cart_members WHERE villager_id = ?');
  const cartOf = db.prepare('SELECT owner_id, code FROM shared_carts WHERE owner_id = ?');
  const membersOf = db.prepare('SELECT villager_id FROM shared_cart_members WHERE owner_id = ? ORDER BY joined_at');

  /** Panier sur lequel agit ce villageois : celui du créateur s'il a rejoint un partage, sinon le sien. */
  function ownerOf(villagerId: string): string {
    return (ownerRow.get(villagerId) as { owner_id: string } | undefined)?.owner_id ?? villagerId;
  }

  function participants(ownerId: string): string[] {
    return [ownerId, ...(membersOf.all(ownerId) as { villager_id: string }[]).map((r) => r.villager_id)];
  }

  function info(villagerId: string): SharedCartInfo | null {
    const owner = ownerOf(villagerId);
    const cart = cartOf.get(owner) as { owner_id: string; code: string } | undefined;
    if (!cart) return null;
    return { code: cart.code, owner, members: participants(owner).slice(1), role: owner === villagerId ? 'owner' : 'member' };
  }

  /** Prévient en direct tous les membres du partage (rien si le panier n'est pas partagé). */
  function notify(ownerId: string, by: string, change: 'items' | 'members' | 'paid' | 'closed', extra: string[] = []) {
    if (!cartOf.get(ownerId) && extra.length === 0) return;
    opts.live?.cart([...participants(ownerId), ...extra], { by, change });
  }

  function newCode() {
    for (;;) {
      const code = Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
      if (!db.prepare('SELECT 1 FROM shared_carts WHERE code = ?').get(code)) return code;
    }
  }

  function create(villagerId: string): SharedCartInfo {
    if (ownerRow.get(villagerId)) {
      throw new SharedCartError(409, 'already_member', 'Vous êtes déjà dans un panier partagé : quittez-le avant d’en ouvrir un.');
    }
    const existing = info(villagerId);
    if (existing) return existing;
    db.prepare('INSERT INTO shared_carts (owner_id, code, created_at) VALUES (?, ?, ?)').run(villagerId, newCode(), now().toISOString());
    return info(villagerId)!;
  }

  function join(villagerId: string, rawCode: unknown): SharedCartInfo {
    const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase().replace(/\s|-/g, '') : '';
    const cart = db.prepare('SELECT owner_id FROM shared_carts WHERE code = ?').get(code) as { owner_id: string } | undefined;
    if (!cart) throw new SharedCartError(404, 'unknown_code', 'Aucun panier partagé avec ce code. Vérifiez les 6 caractères.');
    if (cart.owner_id === villagerId) throw new SharedCartError(409, 'own_cart', 'C’est votre propre panier partagé.');
    if (ownerRow.get(villagerId) || cartOf.get(villagerId)) {
      throw new SharedCartError(409, 'already_member', 'Vous êtes déjà dans un panier partagé : quittez-le avant d’en rejoindre un autre.');
    }
    if (participants(cart.owner_id).length - 1 >= MAX_MEMBERS) {
      throw new SharedCartError(409, 'cart_full', `Ce panier partagé a déjà ${MAX_MEMBERS} invités.`);
    }
    db.prepare('INSERT INTO shared_cart_members (villager_id, owner_id, joined_at) VALUES (?, ?, ?)').run(villagerId, cart.owner_id, now().toISOString());
    notify(cart.owner_id, villagerId, 'members');
    return info(villagerId)!;
  }

  /** Un invité quitte le partage (il retrouve son panier) ; le créateur l'arrête pour tout le monde. */
  function leave(villagerId: string): null {
    const owner = ownerOf(villagerId);
    if (owner !== villagerId) {
      db.prepare('DELETE FROM shared_cart_members WHERE villager_id = ?').run(villagerId);
      notify(owner, villagerId, 'members', [villagerId]);
      return null;
    }
    if (!cartOf.get(villagerId)) return null;
    const everyone = participants(villagerId);
    db.prepare('DELETE FROM shared_carts WHERE owner_id = ?').run(villagerId); // les membres partent avec (ON DELETE CASCADE)
    db.prepare('DELETE FROM shared_cart_members WHERE owner_id = ?').run(villagerId);
    opts.live?.cart(everyone, { by: villagerId, change: 'closed' });
    return null;
  }

  /** Effacement d'un compte : il quitte le partage, ou le ferme s'il l'avait créé ; ses lignes ne portent plus son nom. */
  function forget(villagerId: string) {
    leave(villagerId);
    db.prepare('UPDATE cart_items SET added_by = NULL WHERE added_by = ?').run(villagerId);
  }

  return { ownerOf, participants, info, notify, create, join, leave, forget };
}

export type SharedCartService = ReturnType<typeof createSharedCartService>;
