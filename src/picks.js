import { db } from "./db.js";

export const poolGames = () =>
  db.prepare("SELECT * FROM games WHERE excluded=0 ORDER BY kickoff, id").all();
export const poolSize = () => db.prepare("SELECT COUNT(*) n FROM games WHERE excluded=0").get().n;
export const isLocked = (g, now = Date.now()) => g.status !== "pre" || now >= g.kickoff;

// Late picks: an admin can give someone who hasn't seen the games a window to pick games that already kicked off.
// A started game is open to them if they have no pick on it, or their pick was itself made late (after kickoff).
// Picks made before kickoff stay locked, so nobody can change a real pick after the fact.
export const lateUntil = (userId) => db.prepare("SELECT late_until FROM users WHERE id=?").get(userId)?.late_until || 0;
export const lateOpen = (g, pick, until, now = Date.now()) =>
  until > now && isLocked(g, now) && (pick ? pick.updated_at > g.kickoff : !!(g.home_id && g.away_id));
export const lockedFor = (g, pick, until, now = Date.now()) => isLocked(g, now) && !lateOpen(g, pick, until, now);
// What a late picker sees: the game as if it hadn't started. No score, no winner, no "Final".
export const hideResult = (g) => ({ ...g, status: "pre", status_detail: "", home_score: null, away_score: null, winner_id: null });

export const userPicks = (userId) =>
  Object.fromEntries(db.prepare("SELECT * FROM picks WHERE user_id=?").all(userId).map((p) => [p.game_id, p]));

class PickError extends Error {}
export { PickError };

function loadGame(gameId, userId) {
  const g = db.prepare("SELECT * FROM games WHERE id=? AND excluded=0").get(gameId);
  if (!g) throw new PickError("Game not found");
  const pick = db.prepare("SELECT * FROM picks WHERE user_id=? AND game_id=?").get(userId, gameId);
  if (lockedFor(g, pick, lateUntil(userId))) throw new PickError("This game is locked. Kickoff already happened.");
  return g;
}

// Playoff games without both teams can't be picked yet. Save confidence values for them,
// spread across the range, so a later title pick isn't stuck with whatever single digits are left.
export function reservedValues(heldValues, excludeGameId = null) {
  const n = poolSize();
  const k = poolGames().filter((g) => !isLocked(g) && (!g.home_id || !g.away_id) && g.id !== excludeGameId).length;
  const out = new Set();
  for (let i = 1; i <= k; i++) {
    const target = Math.round((n * i) / (k + 1));
    for (let d = 0; d < n; d++) {
      const v = [target + d, target - d].find((x) => x >= 1 && x <= n && !heldValues.has(x) && !out.has(x));
      if (v) { out.add(v); break; }
    }
  }
  return out;
}

// Pick a winner. A new pick gets the lowest confidence value still free (skipping values saved for TBD playoff games).
export const setWinner = db.transaction((userId, gameId, teamId) => {
  const g = loadGame(gameId, userId);
  if (!teamId || (teamId !== g.home_id && teamId !== g.away_id)) throw new PickError("Pick one of the two teams");
  const existing = db.prepare("SELECT * FROM picks WHERE user_id=? AND game_id=?").get(userId, gameId);
  if (existing) {
    db.prepare("UPDATE picks SET team_id=?, updated_at=? WHERE user_id=? AND game_id=?").run(teamId, Date.now(), userId, gameId);
    return;
  }
  const used = new Set(db.prepare("SELECT confidence FROM picks WHERE user_id=?").all(userId).map((r) => r.confidence));
  const n = poolSize();
  const saved = reservedValues(used, gameId);
  let value = 1;
  while ((used.has(value) || saved.has(value)) && value <= n) value++;
  if (value > n) { value = 1; while (used.has(value) && value <= n) value++; }
  if (value > n) throw new PickError("No confidence points left");
  db.prepare("INSERT INTO picks(user_id,game_id,team_id,confidence,updated_at) VALUES (?,?,?,?,?)").run(userId, gameId, teamId, value, Date.now());
});

// Set confidence. If another unlocked pick holds that value, the two swap.
export const setConfidence = db.transaction((userId, gameId, value) => {
  loadGame(gameId, userId);
  const n = poolSize();
  value = Number(value);
  if (!Number.isInteger(value) || value < 1 || value > n) throw new PickError(`Confidence must be 1 to ${n}`);
  const mine = db.prepare("SELECT * FROM picks WHERE user_id=? AND game_id=?").get(userId, gameId);
  if (!mine) throw new PickError("Pick a winner first");
  if (mine.confidence === value) return;
  const holder = db.prepare("SELECT p.*, g.status, g.kickoff FROM picks p JOIN games g ON g.id=p.game_id WHERE p.user_id=? AND p.confidence=?").get(userId, value);
  if (holder && lockedFor(holder, holder, lateUntil(userId))) throw new PickError(`${value} is already used on a game that has kicked off`);
  const now = Date.now();
  if (holder) {
    db.prepare("UPDATE picks SET confidence=-1 WHERE user_id=? AND game_id=?").run(userId, holder.game_id);
    db.prepare("UPDATE picks SET confidence=?, updated_at=? WHERE user_id=? AND game_id=?").run(value, now, userId, gameId);
    db.prepare("UPDATE picks SET confidence=?, updated_at=? WHERE user_id=? AND game_id=?").run(mine.confidence, now, userId, holder.game_id);
  } else {
    db.prepare("UPDATE picks SET confidence=?, updated_at=? WHERE user_id=? AND game_id=?").run(value, now, userId, gameId);
  }
});

export const setTiebreaker = (userId, value) => {
  const title = db.prepare("SELECT * FROM games WHERE is_title=1 AND excluded=0").get();
  if (title && isLocked(title)) throw new PickError("The title game has kicked off");
  const v = Number(value);
  if (!Number.isInteger(v) || v < 0 || v > 200) throw new PickError("Enter total points, 0 to 200");
  db.prepare("UPDATE users SET tiebreaker=? WHERE id=?").run(v, userId);
};

// Leaderboard for a group. Picks are global per person; groups just pick who you're compared with.
export const groupScoring = (groupId) => db.prepare("SELECT scoring FROM groups_ WHERE id=?").get(groupId)?.scoring || "confidence";
// True when every group this person is in scores 1 point per win, so they never need confidence numbers.
export const simpleOnly = (userId) => {
  const rows = db.prepare("SELECT g.scoring FROM memberships m JOIN groups_ g ON g.id=m.group_id WHERE m.user_id=?").all(userId);
  return rows.length > 0 && rows.every((r) => r.scoring === "simple");
};

export function leaderboard(groupId) {
  const simple = groupScoring(groupId) === "simple";
  const games = poolGames();
  const byId = Object.fromEntries(games.map((g) => [g.id, g]));
  const n = games.length;
  const title = games.find((g) => g.is_title);
  const titleTotal = title?.status === "post" ? (title.home_score ?? 0) + (title.away_score ?? 0) : null;
  const members = db.prepare(`SELECT u.id, u.name, u.tiebreaker, m.role FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.group_id=?`).all(groupId);
  const rows = members.map((u) => {
    const picks = db.prepare("SELECT * FROM picks WHERE user_id=?").all(u.id).filter((p) => byId[p.game_id]);
    let points = 0, correct = 0, wrong = 0, pending = 0, best = null, worst = null;
    const used = new Set();
    for (const p of picks) {
      used.add(p.confidence);
      const g = byId[p.game_id];
      if (g.status === "post" && g.winner_id) {
        if (p.team_id === g.winner_id) { points += simple ? 1 : p.confidence; correct++; if (!best || p.confidence > best.confidence) best = { ...p, game: g }; }
        else { wrong++; if (!worst || p.confidence > worst.confidence) worst = { ...p, game: g }; }
      } else pending += simple ? 1 : p.confidence;
    }
    // Unpicked games that are still open could still earn the top unused values.
    const openUnpicked = games.filter((g) => !isLocked(g) && !picks.find((p) => p.game_id === g.id)).length;
    const unused = [];
    for (let v = n; v >= 1 && unused.length < openUnpicked; v--) if (!used.has(v)) unused.push(v);
    const maxPossible = points + pending + (simple ? openUnpicked : unused.reduce((a, b) => a + b, 0));
    const recent = games.filter((g) => g.status === "post" && g.winner_id).slice(-5).map((g) => {
      const p = picks.find((q) => q.game_id === g.id);
      return p ? (p.team_id === g.winner_id ? "w" : "l") : "n";
    });
    return { ...u, points, correct, wrong, maxPossible, pickedCount: picks.length, best, worst, recent,
      tbDiff: titleTotal != null && u.tiebreaker != null ? Math.abs(titleTotal - u.tiebreaker) : null };
  });
  rows.sort((a, b) => b.points - a.points || (a.tbDiff ?? 999) - (b.tbDiff ?? 999) || b.maxPossible - a.maxPossible || a.name.localeCompare(b.name));
  const leader = rows[0]?.points ?? 0;
  let rank = 0, prev = null;
  rows.forEach((r, i) => {
    if (prev === null || r.points !== prev) rank = i + 1;
    prev = r.points;
    r.rank = rank;
    r.busted = r.maxPossible < leader; // mathematically eliminated
  });
  return rows;
}

// Who picked what on a game. Only call for locked games.
export function gamePicks(groupId, gameId) {
  return db.prepare(`SELECT u.id user_id, u.name, p.team_id, p.confidence FROM memberships m JOIN users u ON u.id=m.user_id
    LEFT JOIN picks p ON p.user_id=u.id AND p.game_id=? WHERE m.group_id=? ORDER BY p.confidence DESC`).all(gameId, groupId);
}

// "UGA -7.5" -> { favId, pts }. Returns null if there's no usable line.
export function parseSpread(g) {
  const m = /^\s*([A-Za-z0-9&.'-]+)\s+-(\d+(?:\.\d+)?)/.exec(g.spread || "");
  if (!m) return null;
  const abbr = m[1].toUpperCase();
  const same = (x) => { x = (x || "").toUpperCase(); return x && (x === abbr || x.startsWith(abbr) || abbr.startsWith(x)); };
  const h = same(g.home_abbr), a = same(g.away_abbr);
  const favId = h && !a ? g.home_id : a && !h ? g.away_id : null; // ESPN sometimes uses AF for AFA
  return favId ? { favId, pts: Number(m[2]) } : null;
}
export const favoriteId = (g) => parseSpread(g)?.favId ?? null;

// Give the open picks (in the given order, most confident first) the highest values not held by locked picks.
function assignValues(userId, orderedGameIds) {
  const n = poolSize();
  const picks = db.prepare("SELECT p.*, g.status, g.kickoff FROM picks p JOIN games g ON g.id=p.game_id WHERE p.user_id=?").all(userId);
  const until = lateUntil(userId);
  const held = new Set(picks.filter((p) => lockedFor(p, p, until)).map((p) => p.confidence));
  const open = new Set(picks.filter((p) => !lockedFor(p, p, until)).map((p) => p.game_id));
  const ids = orderedGameIds.filter((id) => open.has(id));
  for (const p of picks) if (open.has(p.game_id) && !ids.includes(p.game_id)) ids.push(p.game_id); // keep any not listed at the bottom
  const saved = reservedValues(held);
  const values = [];
  for (let v = n; v >= 1 && values.length < ids.length; v--) if (!held.has(v) && !saved.has(v)) values.push(v);
  for (let v = n; v >= 1 && values.length < ids.length; v--) if (!held.has(v) && !values.includes(v)) values.push(v);
  const now = Date.now();
  const tmp = db.prepare("UPDATE picks SET confidence=? WHERE user_id=? AND game_id=?");
  ids.forEach((id, i) => tmp.run(-1 - i, userId, id));
  const set = db.prepare("UPDATE picks SET confidence=?, updated_at=? WHERE user_id=? AND game_id=?");
  ids.forEach((id, i) => set.run(values[i], now, userId, id));
}

export const reorder = db.transaction((userId, gameIds) => {
  if (!Array.isArray(gameIds)) throw new PickError("Bad order");
  assignValues(userId, gameIds.map(String));
});

// Pick the favorite in any open game you haven't picked (optional), then rank by how sure the line says you should be.
export const autoRank = db.transaction((userId, fillPicks) => {
  const games = poolGames().filter((g) => !isLocked(g) && g.home_id && g.away_id);
  if (fillPicks) {
    const mine = userPicks(userId);
    for (const g of games) {
      if (mine[g.id]) continue;
      const fav = favoriteId(g) || ((g.home_rank || 99) <= (g.away_rank || 99) ? g.home_id : g.away_id);
      db.prepare("INSERT INTO picks(user_id,game_id,team_id,confidence,updated_at) VALUES (?,?,?,?,?)").run(userId, g.id, fav, -1000 - Number(g.id) % 100000, Date.now());
    }
  }
  const mine = userPicks(userId);
  const score = (g) => {
    const s = parseSpread(g);
    if (!s) return 0;
    return mine[g.id]?.team_id === s.favId ? s.pts : -s.pts; // picking the underdog = least sure
  };
  const order = games.filter((g) => mine[g.id]).sort((a, b) => score(b) - score(a)).map((g) => g.id);
  assignValues(userId, order);
});
