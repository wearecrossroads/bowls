// Daily SQLite backup next to the database, keeping the last 14.
import fs from "node:fs";
import path from "node:path";
import { db } from "./db.js";

const DIR = process.env.BACKUP_DIR || path.join(path.dirname(process.env.DB_PATH || "./data/pickem.db"), "backups");

export async function backupNow() {
  fs.mkdirSync(DIR, { recursive: true });
  const file = path.join(DIR, `pickem-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.db`);
  await db.backup(file);
  const old = fs.readdirSync(DIR).filter((f) => f.startsWith("pickem-")).sort().slice(0, -14);
  for (const f of old) fs.unlinkSync(path.join(DIR, f));
  return file;
}

export function startBackups() {
  const run = () => backupNow().then((f) => console.log("backup", f)).catch((e) => console.error("backup failed", e.message));
  setTimeout(run, 60e3);
  setInterval(run, 24 * 3600e3);
}
