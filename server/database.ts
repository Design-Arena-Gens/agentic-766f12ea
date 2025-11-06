import Database from "better-sqlite3";
import fs from "fs";
import path from "path";

const DB_FILENAME = process.env.SQLITE_PATH ?? path.join(process.cwd(), "data", "wildcard-bingo.db");

let dbInstance: Database.Database | null = null;

function ensureDirectoryExists(targetPath: string) {
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function runMigrations(db: Database.Database) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS players (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      balance INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS lobbies (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      entry_fee INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS games (
      id TEXT PRIMARY KEY,
      lobby_id TEXT NOT NULL,
      sequence INTEGER NOT NULL,
      status TEXT NOT NULL,
      seat_count INTEGER NOT NULL DEFAULT 0,
      countdown_seconds INTEGER NOT NULL DEFAULT 0,
      call_interval_seconds INTEGER NOT NULL DEFAULT 5,
      master_seed TEXT,
      master_card TEXT,
      numbers_called TEXT NOT NULL DEFAULT '[]',
      winners TEXT NOT NULL DEFAULT '[]',
      prize_pool INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      started_at TEXT,
      ended_at TEXT,
      FOREIGN KEY (lobby_id) REFERENCES lobbies(id)
    );
    CREATE TABLE IF NOT EXISTS seats (
      id TEXT PRIMARY KEY,
      game_id TEXT NOT NULL,
      seat_number INTEGER NOT NULL,
      player_id TEXT NOT NULL,
      player_name TEXT NOT NULL,
      row_values TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      completed_at TEXT,
      joined_at TEXT NOT NULL,
      UNIQUE(game_id, seat_number),
      FOREIGN KEY (game_id) REFERENCES games(id),
      FOREIGN KEY (player_id) REFERENCES players(id)
    );
    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      player_id TEXT NOT NULL,
      game_id TEXT NOT NULL,
      delta INTEGER NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (player_id) REFERENCES players(id),
      FOREIGN KEY (game_id) REFERENCES games(id)
    );
  `);
}

export function getDb() {
  if (dbInstance) {
    return dbInstance;
  }

  ensureDirectoryExists(DB_FILENAME);
  dbInstance = new Database(DB_FILENAME, { verbose: process.env.DEBUG_SQL ? console.log : undefined });
  runMigrations(dbInstance);
  return dbInstance;
}
