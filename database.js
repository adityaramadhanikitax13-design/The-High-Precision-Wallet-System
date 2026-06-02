const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const db = new sqlite3.Database(path.join(__dirname, 'wallet.db'));

// Initialize tables
db.serialize(() => {
  // Ledger table (immutable record)
  db.run(`
    CREATE TABLE IF NOT EXISTS ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      type TEXT NOT NULL, -- 'deposit' or 'transfer'
      amount TEXT NOT NULL, -- stored as string to avoid float issues
      from_user_id TEXT,
      to_user_id TEXT,
      reference_id TEXT NOT NULL, -- unique ID to prevent double processing
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Create index for fast balance calculation
  db.run(`CREATE INDEX IF NOT EXISTS idx_ledger_user_id ON ledger(user_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_ledger_reference ON ledger(reference_id)`);
});

module.exports = db;