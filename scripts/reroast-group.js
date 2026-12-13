// Make fresh scouting-report cards for everyone in a group (with at least 3 open picks).
// Optional: mark the group as a family group and set its who's-who context first.
// Usage: node --env-file=.env scripts/reroast-group.js "<group name>" [--family] [--context "Zac is Dad..."]
import { db } from "../src/db.js";
import { roastPicks } from "../src/roast.js";
const name = process.argv[2];
const g = db.prepare("SELECT * FROM groups_ WHERE name LIKE ? ORDER BY id LIMIT 1").get(name + "%");
if (!g) { console.log("no group named", name); process.exit(1); }
if (process.argv.includes("--family")) db.prepare("UPDATE groups_ SET family=1 WHERE id=?").run(g.id);
const ci = process.argv.indexOf("--context");
if (ci > 0) db.prepare("UPDATE groups_ SET roast_context=? WHERE id=?").run(process.argv[ci + 1], g.id);
const fresh = db.prepare("SELECT name, scoring, family FROM groups_ WHERE id=?").get(g.id);
console.log("group:", fresh);
for (const u of db.prepare("SELECT u.id, u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.group_id=?").all(g.id)) {
  const card = await roastPicks(u.id, { force: true }).catch((e) => (console.error(u.name, e.message), null));
  console.log(`\n${u.name}:`, card ? JSON.stringify(card, null, 2) : "(no card: fewer than 3 open picks)");
}
