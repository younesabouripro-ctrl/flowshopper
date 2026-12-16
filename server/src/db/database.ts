import Database from 'better-sqlite3';

export type DB = Database.Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  brand TEXT NOT NULL,
  category TEXT NOT NULL,
  subcategory TEXT NOT NULL,
  description TEXT NOT NULL,
  size REAL NOT NULL,
  unit TEXT NOT NULL,
  price_bells INTEGER NOT NULL,
  unit_price_bells REAL NOT NULL,
  unit_price_basis TEXT NOT NULL,
  labels TEXT NOT NULL,          -- JSON array
  allergens TEXT,                -- JSON array, NULL = non renseigné
  stock INTEGER NOT NULL,
  nutrition TEXT NOT NULL,       -- JSON object
  nutriscore TEXT
);

CREATE TABLE IF NOT EXISTS villagers (
  id TEXT PRIMARY KEY,
  declared_diets TEXT NOT NULL,
  declared_allergens TEXT NOT NULL,
  favorite_categories TEXT NOT NULL,
  prefs_pending INTEGER NOT NULL DEFAULT 0   -- 1 : modifiées sur le site, pas encore reçues par le service
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  type TEXT NOT NULL,
  session_id TEXT NOT NULL,
  user_id TEXT,
  product_id TEXT,
  payload TEXT NOT NULL,         -- événement complet en JSON
  simulated INTEGER NOT NULL DEFAULT 0,
  forwarded_at TEXT,             -- envoyé au service de recommandation (NULL = en attente)
  forward_error TEXT             -- raison du rejet par le service, s'il l'a refusé
);

CREATE TABLE IF NOT EXISTS rejected_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at TEXT NOT NULL,
  raw TEXT NOT NULL,
  reason TEXT NOT NULL
);

-- Historique de commandes (lot 2) : importé depuis flowshopper_orders.csv, puis complété par le site
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,               -- O-000001
  villager_id TEXT NOT NULL,
  order_number INTEGER NOT NULL,     -- 1re, 2e… commande du villageois
  ordered_at TEXT NOT NULL,          -- AAAA-MM-JJ
  source TEXT NOT NULL DEFAULT 'history' CHECK (source IN ('history', 'site'))
);

CREATE TABLE IF NOT EXISTS order_lines (
  order_id TEXT NOT NULL REFERENCES orders(id),
  product_id TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (order_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_orders_villager ON orders(villager_id, ordered_at);
CREATE INDEX IF NOT EXISTS idx_orders_date ON orders(ordered_at);
CREATE INDEX IF NOT EXISTS idx_order_lines_product ON order_lines(product_id);

-- Panier (lot 2) : gardé côté serveur, lié au compte
CREATE TABLE IF NOT EXISTS cart_items (
  account_id TEXT NOT NULL REFERENCES accounts(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  added_at TEXT NOT NULL,
  PRIMARY KEY (account_id, product_id)
);

-- Connexion par identifiant + code PIN (lot 2)
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,               -- V-0042 pour un villageois, S-0001 pour l'équipe de Nook
  role TEXT NOT NULL CHECK (role IN ('villager', 'staff')),
  pin_hash TEXT,                     -- « sel:empreinte » scrypt ; NULL tant que le PIN n'est pas choisi
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,              -- millisecondes ; bloqué 15 min après 5 erreurs
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,       -- le cookie contient le jeton, la base seulement son empreinte
  account_id TEXT NOT NULL REFERENCES accounts(id),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- Consentements RGPD (personnalisation, analytics), un choix par compte ; version = version du texte du bandeau
CREATE TABLE IF NOT EXISTS consents (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  personalization INTEGER NOT NULL CHECK (personalization IN (0, 1)),
  analytics INTEGER NOT NULL CHECK (analytics IN (0, 1)),
  version TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Effacements à transmettre au service de recommandation (DELETE /villagers/{id}) ; la ligne disparaît une fois reçu
CREATE TABLE IF NOT EXISTS erasures (
  villager_id TEXT PRIMARY KEY,
  requested_at TEXT NOT NULL
);

-- Ruptures signalées au service de recommandation (PUT /stock/{id}) : dernier stock envoyé pour chaque produit
CREATE TABLE IF NOT EXISTS stock_reports (
  product_id TEXT PRIMARY KEY REFERENCES products(id),
  stock INTEGER NOT NULL,
  reported_at TEXT NOT NULL
);

-- Paiements (Stripe, mode test) : un par passage à la caisse. La commande (orders) n'est créée qu'au webhook signé.
-- villager_id sans clé étrangère : il devient un pseudonyme si le villageois efface son compte (justificatif de paiement).
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,               -- P-3f9c0a1b2d4e
  villager_id TEXT NOT NULL,
  session_id TEXT NOT NULL,          -- session d'onglet (pour l'événement order_placed)
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'cancelled', 'failed', 'refunded', 'refund_failed')),
  lines TEXT NOT NULL,               -- JSON [{ product_id, name, quantity, unit_bells }] au moment du passage à la caisse
  total_bells INTEGER NOT NULL,
  stripe_session_id TEXT UNIQUE,
  payment_intent_id TEXT,
  order_id TEXT,                     -- commande créée à la confirmation
  failure TEXT,                      -- raison lisible (carte refusée, rupture…)
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_villager ON payments(villager_id, created_at);

-- Événements Stripe déjà traités : un même événement reçu deux fois n'est traité qu'une fois
CREATE TABLE IF NOT EXISTS stripe_events (
  id TEXT PRIMARY KEY,               -- evt_…
  type TEXT NOT NULL,
  received_at TEXT NOT NULL,
  result TEXT NOT NULL
);

-- Alertes du back-office (bonus) : une seule alerte ouverte par clé (stock:FS-0001, reco:down, payment:P-…).
-- Elle se ferme d'elle-même quand le problème disparaît ; « Vu » la marque comme lue sans la fermer.
CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL,
  kind TEXT NOT NULL,                -- stock_out, stock_low, reco_down, events_rejected, payment_refund, payment_no_webhook
  severity TEXT NOT NULL CHECK (severity IN ('critical', 'warning')),
  audience TEXT NOT NULL CHECK (audience IN ('all', 'manager')),  -- all : gérant et employé ; manager : gérant seul
  title TEXT NOT NULL,
  detail TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  resolved_at TEXT,
  acknowledged_at TEXT,
  acknowledged_by TEXT               -- compte de l'équipe (S-0001), jamais un villageois
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_alerts_open ON alerts(key) WHERE resolved_at IS NULL;

-- Panier partagé (bonus) : le panier du créateur, ouvert à d'autres villageois qui ont son code.
CREATE TABLE IF NOT EXISTS shared_carts (
  owner_id TEXT PRIMARY KEY,          -- le créateur ; c'est son panier (cart_items) qui est partagé, lui seul paie
  code TEXT NOT NULL UNIQUE,          -- 6 caractères à donner aux autres (sans 0/O ni 1/I)
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS shared_cart_members (
  villager_id TEXT PRIMARY KEY,       -- un villageois n'est que dans un panier partagé à la fois
  owner_id TEXT NOT NULL REFERENCES shared_carts(owner_id) ON DELETE CASCADE,
  joined_at TEXT NOT NULL
);

-- Petites valeurs du site (ex. dernier numéro de villageois attribué, pour ne jamais redonner un identifiant effacé)
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_products_category ON products(category, subcategory);
CREATE INDEX IF NOT EXISTS idx_events_type ON events(type);
CREATE INDEX IF NOT EXISTS idx_events_user ON events(user_id);
`;

export function openDb(path: string): DB {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

/** Ajoute aux bases déjà créées les colonnes apparues depuis (la base n'est jamais supprimée). */
function migrate(db: DB) {
  const columns = new Set((db.prepare('PRAGMA table_info(events)').all() as { name: string }[]).map((c) => c.name));
  if (!columns.has('forwarded_at')) db.exec('ALTER TABLE events ADD COLUMN forwarded_at TEXT');
  if (!columns.has('forward_error')) db.exec('ALTER TABLE events ADD COLUMN forward_error TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS idx_events_pending ON events(forwarded_at, id)');
  const villagerColumns = new Set((db.prepare('PRAGMA table_info(villagers)').all() as { name: string }[]).map((c) => c.name));
  if (!villagerColumns.has('prefs_pending')) db.exec('ALTER TABLE villagers ADD COLUMN prefs_pending INTEGER NOT NULL DEFAULT 0');
  const accountColumns = new Set((db.prepare('PRAGMA table_info(accounts)').all() as { name: string }[]).map((c) => c.name));
  // Rôle dans l'équipe de Nook (back-office) : manager = gérant, employee = employé ; NULL pour un villageois
  if (!accountColumns.has('staff_role')) db.exec('ALTER TABLE accounts ADD COLUMN staff_role TEXT');
  // Budget de courses du villageois (aide au budget) : reste sur le site, jamais envoyé au service
  if (!accountColumns.has('budget_bells')) db.exec('ALTER TABLE accounts ADD COLUMN budget_bells INTEGER');
  const cartColumns = new Set((db.prepare('PRAGMA table_info(cart_items)').all() as { name: string }[]).map((c) => c.name));
  // Panier partagé : qui a ajouté la ligne (NULL = le propriétaire du panier, ou un compte effacé depuis)
  if (!cartColumns.has('added_by')) db.exec('ALTER TABLE cart_items ADD COLUMN added_by TEXT');
  const sessionColumns = new Set((db.prepare('PRAGMA table_info(sessions)').all() as { name: string }[]).map((c) => c.name));
  // Session du simulateur de trafic : consentements tirés au hasard (JSON) ; NULL pour une vraie session
  if (!sessionColumns.has('simulated')) db.exec('ALTER TABLE sessions ADD COLUMN simulated TEXT');
  const paymentColumns = new Set((db.prepare('PRAGMA table_info(payments)').all() as { name: string }[]).map((c) => c.name));
  // Retour du villageois sur la page de paiement (venant de Stripe) : sans webhook ensuite, une alerte est levée
  if (!paymentColumns.has('returned_at')) db.exec('ALTER TABLE payments ADD COLUMN returned_at TEXT');
}
