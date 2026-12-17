import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const DB_PATH = process.env.DB_PATH || "./data/pickem.db";
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  login_key TEXT NOT NULL UNIQUE,          -- permanent personal login link
  is_admin INTEGER NOT NULL DEFAULT 0,
  tiebreaker INTEGER,                      -- total points guess for the title game
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS magic_links (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS groups_ (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  invite_code TEXT NOT NULL UNIQUE,
  roast_level TEXT NOT NULL DEFAULT 'medium',  -- off | mild | medium | spicy
  roast_context TEXT NOT NULL DEFAULT '',      -- inside jokes the commissioner adds
  prize TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS memberships (
  group_id INTEGER NOT NULL REFERENCES groups_(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member',         -- member | commissioner
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (group_id, user_id)
);
CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY,                         -- ESPN event id
  name TEXT NOT NULL,                          -- bowl name
  kickoff INTEGER NOT NULL,                    -- epoch ms
  status TEXT NOT NULL DEFAULT 'pre',          -- pre | in | post
  status_detail TEXT NOT NULL DEFAULT '',
  is_cfp INTEGER NOT NULL DEFAULT 0,
  is_title INTEGER NOT NULL DEFAULT 0,
  venue TEXT NOT NULL DEFAULT '',
  tv TEXT NOT NULL DEFAULT '',
  spread TEXT NOT NULL DEFAULT '',
  home_id TEXT, home_name TEXT, home_abbr TEXT, home_logo TEXT, home_color TEXT, home_rank INTEGER, home_record TEXT, home_score INTEGER,
  away_id TEXT, away_name TEXT, away_abbr TEXT, away_logo TEXT, away_color TEXT, away_rank INTEGER, away_record TEXT, away_score INTEGER,
  winner_id TEXT,
  excluded INTEGER NOT NULL DEFAULT 0,         -- admin can drop a game from the pool
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS picks (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  team_id TEXT NOT NULL,
  confidence INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, game_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS picks_conf_unique ON picks(user_id, confidence);
CREATE TABLE IF NOT EXISTS roasts (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES groups_(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,  -- null = group recap
  text TEXT NOT NULL,
  trigger_key TEXT NOT NULL,                   -- which set of finished games triggered it
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS roasts_group ON roasts(group_id, created_at);
CREATE TABLE IF NOT EXISTS pick_roasts (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  picks_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pick_roasts_user ON pick_roasts(user_id, created_at);
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
`);

// Small migrations for columns added after launch.
for (const sql of [
  "ALTER TABLE pick_roasts ADD COLUMN card TEXT",
  "ALTER TABLE roasts ADD COLUMN kind TEXT NOT NULL DEFAULT 'roast'",
  "ALTER TABLE users ADD COLUMN parent_id INTEGER REFERENCES users(id) ON DELETE CASCADE", // kid players have no email
  "ALTER TABLE users ADD COLUMN remind_off INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE groups_ ADD COLUMN family INTEGER NOT NULL DEFAULT 0", // family voice for roasts, no betting talk
  "ALTER TABLE groups_ ADD COLUMN scoring TEXT NOT NULL DEFAULT 'confidence'", // confidence or simple
  "ALTER TABLE users ADD COLUMN late_until INTEGER NOT NULL DEFAULT 0", // admin lets someone pick games that already kicked off
]) { try { db.exec(sql); } catch { /* already there */ } }

export const kv = {
  get: (k) => db.prepare("SELECT v FROM kv WHERE k=?").get(k)?.v ?? null,
  set: (k, v) => db.prepare("INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(k, String(v)),
};
