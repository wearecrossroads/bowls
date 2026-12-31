// Prints a person's private widget feed address, making one the first time.
// Usage: node --env-file=.env scripts/feed-address.js email [--new]   (--new replaces the old address)
import { db } from "../src/db.js";
import { feedAddress } from "../src/feed.js";
const [email, flag] = process.argv.slice(2);
const u = email && db.prepare("SELECT id FROM users WHERE email=?").get(email);
if (!u) { console.error("Usage: node --env-file=.env scripts/feed-address.js email [--new] (no player with that email)"); process.exit(1); }
console.log(feedAddress(u.id, flag === "--new"));
