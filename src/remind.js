// Night-before reminder: around 7 PM Eastern, email anyone with games before tomorrow night they haven't picked.
// Kids have no email, so their missing picks go to the parent. Off until an admin turns it on.
import { db, kv } from "./db.js";
import { poolGames, isLocked } from "./picks.js";
import * as auth from "./auth.js";

const ET = "America/New_York";
const etParts = (ms) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: ET, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false }).formatToParts(ms).map((p) => [p.type, p.value]));
const etDay = (ms) => { const p = etParts(ms); return `${p.year}-${p.month}-${p.day}`; };
const fmtWhen = (ms) => new Date(ms).toLocaleString("en-US", { timeZone: ET, weekday: "short", hour: "numeric", minute: "2-digit" }) + " ET";

export const remindersOn = () => kv.get("reminders_on") === "1";

// Games that kick off between now and the end of tomorrow (Eastern) and can still be picked.
function upcoming(now) {
  const tomorrow = etDay(now + 24 * 3600e3);
  return poolGames().filter((g) => !isLocked(g, now) && g.home_id && g.away_id && etDay(g.kickoff) <= tomorrow);
}

const missingFor = (userId, games) => {
  const have = new Set(db.prepare("SELECT game_id FROM picks WHERE user_id=?").all(userId).map((r) => r.game_id));
  return games.filter((g) => !have.has(g.id));
};

// Build every email that would go out right now. Exported so the admin page can preview it.
export function buildReminders(now = Date.now()) {
  const games = upcoming(now);
  if (!games.length) return [];
  const out = [];
  for (const u of db.prepare("SELECT * FROM users WHERE parent_id IS NULL AND email NOT LIKE '%@kid.invalid' AND COALESCE(remind_off,0)=0").all()) {
    if (!db.prepare("SELECT 1 FROM memberships WHERE user_id=?").get(u.id)) continue;
    const mine = missingFor(u.id, games);
    const kids = db.prepare("SELECT * FROM users WHERE parent_id=?").all(u.id).map((k) => ({ k, miss: missingFor(k.id, games) })).filter((x) => x.miss.length);
    if (!mine.length && !kids.length) continue;
    const line = (g) => `- ${g.name}, ${fmtWhen(g.kickoff)}: ${g.away_name} vs ${g.home_name}`;
    const total = mine.length + kids.reduce((a, x) => a + x.miss.length, 0);
    const subject = `${total} bowl pick${total > 1 ? "s" : ""} still open before tomorrow night`;
    const parts = [`Hey ${u.name},`, ""];
    if (mine.length) parts.push("These games lock at kickoff and you haven't picked them yet:", ...mine.map(line), "");
    for (const { k, miss } of kids) parts.push(`${k.name} still needs ${miss.length === 1 ? "a pick" : `${miss.length} picks`}:`, ...miss.map(line), "");
    parts.push(`Make your picks: ${auth.loginLink(u)}`);
    if (kids.length) parts.push(`(Open Me, then "Pick as" to hand the phone over.)`);
    parts.push("", "Picks lock at kickoff. No money, just bragging rights.", `Don't want these? Turn them off on your Me page: ${auth.baseUrl()}/me`);
    out.push({ user: u, subject, text: parts.join("\n"), total });
  }
  return out;
}

export async function maybeSendReminders(now = Date.now()) {
  if (!remindersOn() || !auth.emailEnabled()) return 0;
  const p = etParts(now);
  if (Number(p.hour) < 19) return 0;
  const key = `reminded:${etDay(now)}`;
  if (kv.get(key)) return 0;
  kv.set(key, "1"); // once a day, even if a send fails
  let sent = 0;
  for (const m of buildReminders(now)) {
    try { await auth.sendEmail(m.user.email, m.subject, m.text); sent++; } catch (e) { console.error("reminder failed", m.user.id, e.message); }
  }
  console.log(`reminders sent: ${sent}`);
  return sent;
}
