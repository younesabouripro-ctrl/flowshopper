// `npm run seed` : réimporte les CSV dans la base du site.
import { config } from '../config.js';
import { openDb } from './database.js';
import { seed } from './seed.js';

const db = openDb(config.databasePath);
const result = seed(db);
console.log(`Import terminé : ${result.products} produits, ${result.villagers} villageois → ${config.databasePath}`);
db.close();
