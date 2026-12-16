import { describe, expect, it } from 'vitest';
import {
  allergenLabel,
  categoryLabel,
  describeAllergens,
  formatBells,
  formatSize,
  formatUnitPrice,
  productLabel,
  stockStatus,
} from '../src/lib/format';
import { getSessionId } from '../src/lib/tracking';

describe('format', () => {
  it('affiche les prix en clochettes et le prix unitaire', () => {
    expect(formatBells(173)).toBe('173 clochettes');
    expect(formatUnitPrice(1127.5, 'per kg')).toMatch(/1\s?127,5 clochettes le kilo/);
    expect(formatUnitPrice(5, 'per unknown')).toBe('5 clochettes per unknown');
  });

  it('affiche les tailles', () => {
    expect(formatSize(1, 'piece')).toBe('1 pièce');
    expect(formatSize(6, 'piece')).toBe('6 pièces');
    expect(formatSize(400, 'g')).toBe('400 g');
  });

  it('ne présente jamais des allergènes non renseignés comme sûrs', () => {
    expect(describeAllergens(null)).toContain('non renseignés');
    expect(describeAllergens([])).toBe('Aucun allergène déclaré');
    expect(describeAllergens(['milk', 'nuts'])).toBe('Contient : lait, fruits à coque');
  });

  it('traduit les codes et garde les inconnus tels quels', () => {
    expect(allergenLabel('xyz')).toBe('xyz');
    expect(productLabel('organic')).toBe('Bio');
    expect(productLabel('xyz')).toBe('xyz');
    expect(categoryLabel('Food')).toBe('Alimentation');
    expect(categoryLabel('Autre')).toBe('Autre');
  });

  it('donne l’état du stock', () => {
    expect(stockStatus(0).tone).toBe('out');
    expect(stockStatus(3)).toEqual({ text: 'Plus que 3 en stock', tone: 'low' });
    expect(stockStatus(50).tone).toBe('ok');
  });
});

describe('getSessionId', () => {
  it('réutilise l’identifiant de l’onglet', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const a = getSessionId(storage);
    expect(getSessionId(storage)).toBe(a);
  });

  it('fonctionne même sans stockage disponible', () => {
    const broken = { getItem: () => { throw new Error('bloqué'); }, setItem: () => undefined };
    expect(getSessionId(broken)).toBeTruthy();
    expect(getSessionId(null)).toBeTruthy();
  });
});

import { shortName } from '../src/lib/format';
describe('shortName', () => {
  it('retire la marque en tête du nom, et seulement elle', () => {
    expect(shortName('Coral Bay Gourmet Baguette 1 piece', 'Coral Bay Gourmet')).toBe('Baguette 1 piece');
    expect(shortName('Baguette maison', 'Coral Bay Gourmet')).toBe('Baguette maison');
  });
});
