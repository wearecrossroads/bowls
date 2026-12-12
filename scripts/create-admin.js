// Usage: node scripts/create-admin.js "Zac" zac@example.com
import { db } from "../src/db.js";
import { createUser, loginLink } from "../src/auth.js";
const [name, email] = process.argv.slice(2);
if (!name || !email) { console.error('Usage: node scripts/create-admin.js "Name" email'); process.exit(1); }
let u = db.prepare("SELECT * FROM users WHERE email=?").get(email.toLowerCase());
if (u) db.prepare("UPDATE users SET is_admin=1 WHERE id=?").run(u.id);
else u = createUser(name, email, true);
console.log(`Admin ready. Login link:\n${loginLink(u)}`);
