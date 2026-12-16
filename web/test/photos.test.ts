import { describe, expect, it } from 'vitest';
import { PHOTO_TYPES, productPhoto } from '../src/lib/photos';

describe('photos par type de produit', () => {
  const available = new Map([['baguette', '/assets/baguette-abc.jpg']]);

  it('utilise la photo du type quand elle a été déposée', () => {
    expect(productPhoto('Coral Bay Gourmet Baguette 1 piece', 'Bakery', available)).toBe('/assets/baguette-abc.jpg');
  });

  it('renvoie null tant que la photo du type manque (l’illustration reste affichée)', () => {
    expect(productPhoto('Driftwood Farms Cheddar cheese 400 g', 'Dairy & Eggs', available)).toBeNull();
    expect(productPhoto('Coral Bay Gourmet Baguette 1 piece', 'Bakery')).toBeNull(); // dossier vide
  });

  it('donne un nom de fichier différent à chaque type', () => {
    const files = Object.values(PHOTO_TYPES).map((t) => t.file);
    expect(new Set(files).size).toBe(files.length);
  });
});
