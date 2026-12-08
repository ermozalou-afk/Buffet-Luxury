import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.DB_PATH || path.join(__dirname, 'aurum_ember.db');

const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

// Initialize tables
db.exec(`
  CREATE TABLE IF NOT EXISTS menu_items (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL CHECK(category IN ('beef', 'lobster', 'chicken', 'sides', 'sauces')),
    description TEXT NOT NULL,
    available INTEGER DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS reservations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_code TEXT UNIQUE NOT NULL,
    guest_name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL,
    party_size INTEGER NOT NULL CHECK(party_size BETWEEN 1 AND 12),
    seating_tier TEXT NOT NULL CHECK(seating_tier IN ('Obsidian Booth', 'Chef''s Counter', 'Gold Vault Private')),
    reservation_time TEXT NOT NULL,
    status TEXT DEFAULT 'confirmed',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS table_rounds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    table_number TEXT NOT NULL,
    round_number INTEGER NOT NULL,
    status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'preparing', 'served', 'cancelled')),
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS round_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    round_id INTEGER NOT NULL,
    menu_item_id TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    sauces_json TEXT DEFAULT '[]',
    notes TEXT DEFAULT '',
    FOREIGN KEY (round_id) REFERENCES table_rounds(id) ON DELETE CASCADE,
    FOREIGN KEY (menu_item_id) REFERENCES menu_items(id)
  );
`);

// Seed initial menu if empty
const count = db.prepare('SELECT COUNT(*) AS total FROM menu_items').get().total;

if (count === 0) {
  const insert = db.prepare(`
    INSERT INTO menu_items (id, name, category, description)
    VALUES (?, ?, ?, ?)
  `);

  const seedItems = [
    { id: 'wagyu-truffle', name: 'Truffle Wagyu Sovereign', category: 'beef', description: 'A5 Wagyu patty, aged Comté, black truffle emulsion, toasted brioche.' },
    { id: 'maine-lobster', name: 'Butter-Poached Maine Lobster', category: 'lobster', description: 'Warm butter-poached lobster tail, lemon-garlic aioli, crispy shallots.' },
    { id: 'buttermilk-chicken', name: 'Crispy Buttermilk Chicken', category: 'chicken', description: 'Double-dredged thigh, spicy chili mayo, bread-and-butter pickles.' },
    { id: 'golden-tenders', name: 'Golden Crispy Chicken Tenders', category: 'sides', description: 'Hand-breaded tenderloins served with your choice of vault sauces.' },
    { id: 'sweet-potato-fries', name: 'Caramelized Sweet Potato Fries', category: 'sides', description: 'Crisp sweet potato batons, flaky sea salt, smoked paprika dust.' },
    { id: 'potato-fries', name: 'Triple-Cooked Potato Fries', category: 'sides', description: 'Beef-tallow style triple-cooked russets, rosemary salt.' },
    { id: 'sauce-truffle', name: 'Black Truffle Sauce', category: 'sauces', description: 'Périgord truffle emulsion with cracked black pepper.' },
    { id: 'sauce-aioli', name: 'Roasted Garlic Aioli', category: 'sauces', description: 'Slow-confit garlic whipped with Meyer lemon zest.' },
    { id: 'sauce-spicy-mayo', name: 'Spicy Chili Mayo', category: 'sauces', description: 'Calabrian chili oil folded into rich house mayonnaise.' },
    { id: 'sauce-bbq', name: 'Smoky Honey BBQ', category: 'sauces', description: 'Bourbon-barrel smoked molasses, wildflower honey, charred tomato.' }
  ];

  db.exec('BEGIN');
  try {
    for (const item of seedItems) {
      insert.run(item.id, item.name, item.category, item.description);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export default db;
