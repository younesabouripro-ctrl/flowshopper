import { readFileSync } from 'node:fs';
import { parse } from 'csv-parse/sync';

import type { OrderLine, Product, Villager } from '../types.js';

type Row = Record<string, string>;

const splitList = (value: string | undefined): string[] =>
  (value ?? '')
    .split('|')
    .map((v) => v.trim())
    .filter(Boolean);

const toNumber = (value: string | undefined): number | null => {
  if (value === undefined || value.trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

export function rowToProduct(row: Row): Product {
  const allergens = row.allergens?.trim() ? splitList(row.allergens) : null;
  return {
    id: row.id,
    name: row.name,
    brand: row.brand,
    category: row.category,
    subcategory: row.subcategory,
    description: row.description,
    size: toNumber(row.size) ?? 0,
    unit: row.unit,
    priceBells: toNumber(row.price_bells) ?? 0,
    unitPriceBells: toNumber(row.unit_price_bells) ?? 0,
    unitPriceBasis: row.unit_price_basis,
    labels: splitList(row.labels),
    allergens,
    stock: toNumber(row.stock) ?? 0,
    nutrition: {
      energyKcal: toNumber(row.energy_kcal),
      fatG: toNumber(row.fat_g),
      saturatedFatG: toNumber(row.saturated_fat_g),
      sugarsG: toNumber(row.sugars_g),
      saltG: toNumber(row.salt_g),
      proteinG: toNumber(row.protein_g),
      fiberG: toNumber(row.fiber_g),
    },
    nutriscore: row.nutriscore?.trim() ? row.nutriscore.trim().toUpperCase() : null,
  };
}

export function rowToVillager(row: Row): Villager {
  return {
    id: row.user_id,
    declaredDiets: splitList(row.declared_diets),
    declaredAllergens: splitList(row.declared_allergens),
    favoriteCategories: splitList(row.favorite_categories),
  };
}

export function rowToOrderLine(row: Row): OrderLine {
  return {
    orderId: row.order_id,
    villagerId: row.user_id,
    orderNumber: toNumber(row.order_number) ?? 0,
    orderDate: row.order_date,
    productId: row.product_id,
    quantity: toNumber(row.quantity) ?? 1,
  };
}

const readCsv = (text: string): Row[] =>
  parse(text, { columns: true, skip_empty_lines: true, trim: false }) as Row[];

export const parseCatalog = (text: string): Product[] => readCsv(text).map(rowToProduct);
export const parseVillagers = (text: string): Villager[] => readCsv(text).map(rowToVillager);

export const parseOrders = (text: string): OrderLine[] => readCsv(text).map(rowToOrderLine);

export const loadCatalog = (path: string) => parseCatalog(readFileSync(path, 'utf8'));
export const loadVillagers = (path: string) => parseVillagers(readFileSync(path, 'utf8'));
export const loadOrders = (path: string) => parseOrders(readFileSync(path, 'utf8'));
