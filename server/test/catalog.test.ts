import { describe, expect, it } from 'vitest';
import { parseCatalog, parseVillagers } from '../src/db/csv.js';

const HEADER =
  'id,name,brand,category,subcategory,description,size,unit,price_bells,unit_price_bells,unit_price_basis,labels,allergens,stock,energy_kcal,fat_g,saturated_fat_g,sugars_g,salt_g,protein_g,fiber_g,nutriscore';

describe('parseCatalog', () => {
  it('lit les champs, les listes séparées par | et les nombres', () => {
    const csv = `${HEADER}\nFS-0002,Brioche,Coral Bay,Food,Bakery,"Douce, dorée",400,g,451,1127.5,per kg,vegetarian,eggs|gluten|milk,102,316,6.9,0.8,12.3,1.1,8.4,3.2,c`;
    const [p] = parseCatalog(csv);
    expect(p.id).toBe('FS-0002');
    expect(p.description).toBe('Douce, dorée');
    expect(p.priceBells).toBe(451);
    expect(p.unitPriceBasis).toBe('per kg');
    expect(p.labels).toEqual(['vegetarian']);
    expect(p.allergens).toEqual(['eggs', 'gluten', 'milk']);
    expect(p.nutrition.energyKcal).toBe(316);
    expect(p.nutriscore).toBe('C');
  });

  it("garde un champ allergènes vide comme « non renseigné » (null), jamais comme une liste vide", () => {
    const csv = `${HEADER}\nFS-0900,Savon,Bubble,Personal Care,Soap,Savon,1,piece,90,90,per piece,,,10,,,,,,,,`;
    const [p] = parseCatalog(csv);
    expect(p.allergens).toBeNull();
    expect(p.labels).toEqual([]);
    expect(p.nutriscore).toBeNull();
    expect(p.nutrition.energyKcal).toBeNull();
  });
});

describe('parseVillagers', () => {
  it('lit les préférences déclarées', () => {
    const csv = 'user_id,declared_diets,declared_allergens,favorite_categories\nV-0001,vegan,nuts|milk,Dairy & Eggs\nV-0002,,,';
    const [a, b] = parseVillagers(csv);
    expect(a).toEqual({ id: 'V-0001', declaredDiets: ['vegan'], declaredAllergens: ['nuts', 'milk'], favoriteCategories: ['Dairy & Eggs'] });
    expect(b.declaredAllergens).toEqual([]);
  });
});
