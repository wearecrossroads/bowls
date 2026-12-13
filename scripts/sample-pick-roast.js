// Prints a scouting-report card for a player's current picks. Saves nothing.
// Usage: node --env-file=.env scripts/sample-pick-roast.js [userName] [--simple]
import { db } from "../src/db.js";
import { roastPicks } from "../src/roast.js";
const name = process.argv[2];
const asSimple = process.argv.includes("--simple"); // pretend they are only in 1-point groups
const u = name ? db.prepare("SELECT id,name FROM users WHERE name LIKE ?").get(name + "%")
  : db.prepare("SELECT u.id,u.name FROM users u JOIN picks p ON p.user_id=u.id GROUP BY u.id ORDER BY COUNT(*) DESC LIMIT 1").get();
if (!u) { console.log("no player with picks"); process.exit(0); }
const card = await roastPicks(u.id, { force: true, dryRun: true, asSimple });
console.log(u.name, JSON.stringify(card, null, 2));
