// Read-only standings feed for one person's phone widget. The address holds a random id kept in the
// kv table (feed:<id> -> user id). It is not a login key: it can only return that person's own numbers.
import { db, kv } from "./db.js";
import { poolGames, leaderboard } from "./picks.js";
import { token, baseUrl } from "./auth.js";

// Yesterday's ranks as the group page knows them, rolled over to today. Reads only.
export function rankSnapshot(groupId) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const snap = JSON.parse(kv.get(`ranks:${groupId}`) || "null") || { date: today, ranks: {}, prev: {} };
  if (snap.date !== today) { snap.prev = snap.ranks; snap.date = today; }
  return snap;
}

// One address per person. Asking again returns the same one; fresh=true replaces it.
export const feedAddress = db.transaction((userId, fresh = false) => {
  const own = db.prepare("SELECT k FROM kv WHERE k LIKE 'feed:%' AND v=?");
  if (fresh) for (const { k } of own.all(String(userId))) db.prepare("DELETE FROM kv WHERE k=?").run(k);
  let key = own.get(String(userId))?.k;
  if (!key) { key = `feed:${token(32)}`; kv.set(key, userId); }
  return `${baseUrl()}/feed/${key.slice(5)}`;
});

export function feedFor(id) {
  const uid = Number(kv.get(`feed:${id}`));
  if (!uid || !db.prepare("SELECT 1 FROM users WHERE id=?").get(uid)) return null;
  const games = poolGames();
  const groups = db.prepare("SELECT g.id, g.name, g.scoring FROM memberships m JOIN groups_ g ON g.id=m.group_id WHERE m.user_id=? ORDER BY g.name").all(uid);
  return {
    synced: kv.get("last_sync"),
    final: games.filter((g) => g.status === "post").length,
    total: games.length,
    live: games.some((g) => g.status === "in"),
    groups: groups.map((g) => {
      const board = leaderboard(g.id);
      const me = board.find((r) => r.id === uid);
      const others = board.filter((r) => r.id !== uid).map((r) => r.points);
      const prev = rankSnapshot(g.id).prev[uid];
      return {
        name: g.name, scoring: g.scoring, rank: me.rank, tied: others.includes(me.points), players: board.length,
        points: me.points, correct: me.correct, wrong: me.wrong, max: me.maxPossible,
        behind: board[0].points - me.points,
        ahead: me.rank === 1 && others.length ? me.points - Math.max(...others) : 0,
        move: prev ? prev - me.rank : 0,
      };
    }),
  };
}
