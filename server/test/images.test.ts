import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { type DB, openDb } from '../src/db/database.js';
import { seed } from '../src/db/seed.js';
import { createImageIndex } from '../src/services/images.js';

let db: DB;
let app: ReturnType<typeof buildApp>;

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fs-images-'));
  writeFileSync(join(dir, 'FS-0001.jpg'), 'fausse-photo');
  writeFileSync(join(dir, 'notes.txt'), 'ignoré');
  db = openDb(':memory:');
  seed(db, { withOrders: false });
  app = buildApp(db, { images: createImageIndex(dir) });
  await app.ready();
});

afterAll(async () => {
  await app.close();
  db.close();
});

describe('photos des produits', () => {
  it('donne une URL aux produits qui ont une photo, null aux autres', async () => {
    expect((await app.inject('/api/products/FS-0001')).json().imageUrl).toBe('/api/images/FS-0001.jpg');
    expect((await app.inject('/api/products/FS-0002')).json().imageUrl).toBeNull();
    const list = (await app.inject('/api/products?q=Baguette&limit=100')).json();
    expect(list.items.find((p: { id: string }) => p.id === 'FS-0001').imageUrl).toBe('/api/images/FS-0001.jpg');
  });

  it('sert la photo avec le bon type', async () => {
    const res = await app.inject('/api/images/FS-0001.jpg');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.body).toBe('fausse-photo');
  });

  it('refuse tout fichier hors de l’index', async () => {
    for (const file of ['FS-0002.jpg', 'notes.txt', '..%2F..%2Fetc%2Fpasswd']) {
      expect((await app.inject(`/api/images/${file}`)).statusCode).toBe(404);
    }
  });

  it('ignore un dossier inexistant', () => {
    expect(createImageIndex('/nulle/part').count()).toBe(0);
  });
});
