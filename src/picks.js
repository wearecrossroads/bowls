import { db } from "./db.js";

export const poolGames = () =>
  db.prepare("SELECT * FROM games WHERE excluded=0 ORDER BY kickoff, id").all();
export const poolSize = () => db.prepare("SELECT COUNT(*) n FROM games WHERE excluded=0").get().n;
export const isLocked = (g, now = Date.now()) => g.status !== "pre" || now >= g.kickoff;

export const userPicks = (userId) =>
  Object.fromEntries(db.prepare("SELECT * FROM picks WHERE user_id=?").all(userId).map((p) => [p.game_id, p]));

class PickError extends Error {}
export { PickError };

function loadGame(gameId) {
  const g = db.prepare("SELECT * FROM games WHERE id=? AND excluded=0").get(gameId);
  if (!g) throw new PickError("Game not found");
  if (isLocked(g)) throw new PickError("This game is locked. Kickoff already happened.");
  return g;
}

// Pick a winner. A new pick gets the lowest confidence value still free.
export const setWinner = db.transaction((userId, gameId, teamId) => {
  const g = loadGame(gameId);
  if (!teamId || (teamId !== g.home_id && teamId !== g.away_id)) throw new PickError("Pick one of the two teams");
  const existing = db.prepare("SELECT * FROM picks WHERE user_id=? AND game_id=?").get(userId, gameId);
  if (existing) {
    db.prepare("UPDATE picks SET team_id=?, updated_at=? WHERE user_id=? AND game_id=?").run(teamId, Date.now(), userId, gameId);
    return;
  }
  const used = new Set(db.prepare("SELECT confidence FROM picks WHERE user_id=?").all(userId).map((r) => r.confidence));
  const n = poolSize();
  let value = 1;
  while (used.has(value) && value <= n) value++;
  if (value > n) throw new PickError("No confidence points left");
  db.prepare("INSERT INTO picks(user_id,game_id,team_id,confidence,updated_at) VALUES (?,?,?,?,?)").run(userId, gameId, teamId, value, Date.now());
});

// Set confidence. If another unlocked pick holds that value, the two swap.
export const setConfidence = db.transaction((userId, gameId, value) => {
  loadGame(gameId);
  const n = poolSize();
  value = Number(value);
  if (!Number.isInteger(value) || value < 1 || value > n) throw new PickError(`Confidence must be 1 to ${n}`);
  const mine = db.prepare("SELECT * FROM picks WHERE user_id=? AND game_id=?").get(userId, gameId);
  if (!mine) throw new PickError("Pick a winner first");
  if (mine.confidence === value) return;
  const holder = db.prepare("SELECT p.*, g.status, g.kickoff FROM picks p JOIN games g ON g.id=p.game_id WHERE p.user_id=? AND p.confidence=?").get(userId, value);
  if (holder && isLocked(holder)) throw new PickError(`${value} is already used on a game that has kicked off`);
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
export function leaderboard(groupId) {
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
        if (p.team_id === g.winner_id) { points += p.confidence; correct++; if (!best || p.confidence > best.confidence) best = { ...p, game: g }; }
        else { wrong++; if (!worst || p.confidence > worst.confidence) worst = { ...p, game: g }; }
      } else pending += p.confidence;
    }
    // Unpicked games that are still open could still earn the top unused values.
    const openUnpicked = games.filter((g) => !isLocked(g) && !picks.find((p) => p.game_id === g.id)).length;
    const unused = [];
    for (let v = n; v >= 1 && unused.length < openUnpicked; v--) if (!used.has(v)) unused.push(v);
    const maxPossible = points + pending + unused.reduce((a, b) => a + b, 0);
    return { ...u, points, correct, wrong, maxPossible, pickedCount: picks.length, best, worst,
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
