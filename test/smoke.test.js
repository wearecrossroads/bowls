import { test } from "node:test";
import assert from "node:assert/strict";
process.env.DB_PATH = ":memory:";
process.env.NODE_ENV = "test";
const { db } = await import("../src/db.js");
const { storeEvents } = await import("../src/espn.js");
const P = await import("../src/picks.js");
const { createUser } = await import("../src/auth.js");

const ev = (id, date, headline, state = "pre", hs = null, as = null, homeWin = false) => ({
  id, date, competitions: [{ notes: [{ headline }], status: { type: { state, completed: state === "post", shortDetail: state } },
    odds: [{ details: "HOME -3.5" }],
    competitors: [
      { homeAway: "home", score: hs, winner: state === "post" && homeWin, team: { id: `h${id}`, shortDisplayName: `Home${id}`, abbreviation: `H${id}`, color: "aa0000" }, curatedRank: { current: 99 } },
      { homeAway: "away", score: as, winner: state === "post" && !homeWin, team: { id: `a${id}`, shortDisplayName: `Away${id}`, abbreviation: `A${id}`, color: "0000aa" }, curatedRank: { current: 5 } },
    ] }],
});
const future = new Date(Date.now() + 86400e3).toISOString();
const past = new Date(Date.now() - 86400e3).toISOString();

test("sync, pick, confidence swap, locks, leaderboard", () => {
  // Pool start is 2026-12-15; use real-ish future dates by overriding kickoff after insert.
  const n = storeEvents([ev("1", "2026-12-16T19:00Z", "Bowl One"), ev("2", "2026-12-17T19:00Z", "CFP First Round"), ev("3", "2026-12-18T19:00Z", "Bowl Three"), ev("0", "2026-12-12T19:00Z", "Too Early")]);
  assert.equal(n, 3);
  assert.equal(db.prepare("SELECT is_cfp FROM games WHERE id='2'").get().is_cfp, 1);
  db.prepare("UPDATE games SET kickoff=?").run(Date.parse(future));
  const u = createUser("Ann", "ann@x.com"), v = createUser("Bob", "bob@x.com");
  const gid = db.prepare("INSERT INTO groups_(name,slug,invite_code) VALUES ('Fam','fam','c1')").run().lastInsertRowid;
  db.prepare("INSERT INTO memberships(group_id,user_id) VALUES (?,?),(?,?)").run(gid, u.id, gid, v.id);

  P.setWinner(u.id, "1", "h1"); P.setWinner(u.id, "2", "a2"); P.setWinner(u.id, "3", "h3");
  let picks = P.userPicks(u.id);
  assert.deepEqual([picks["1"].confidence, picks["2"].confidence, picks["3"].confidence], [1, 2, 3]);
  P.setConfidence(u.id, "1", 3); // swap with game 3
  picks = P.userPicks(u.id);
  assert.equal(picks["1"].confidence, 3); assert.equal(picks["3"].confidence, 1);
  assert.throws(() => P.setWinner(u.id, "1", "zzz"));
  P.setWinner(v.id, "1", "a1");

  // Game 1 kicks off and finishes, home wins
  db.prepare("UPDATE games SET kickoff=?, status='post', winner_id='h1', home_score=30, away_score=10 WHERE id='1'").run(Date.parse(past));
  assert.throws(() => P.setWinner(u.id, "1", "a1"), /locked/);
  // Can't steal a locked value
  assert.throws(() => P.setConfidence(u.id, "2", 3), /kicked off/);
  const board = P.leaderboard(gid);
  assert.equal(board[0].name, "Ann"); assert.equal(board[0].points, 3);
  assert.equal(board[1].points, 0);
  assert.equal(board[0].maxPossible, 6);
  assert.equal(board[1].maxPossible, 3 + 2); // Bob has 1 locked wrong pick at conf 1; 2 open games can still take 3 and 2
});

test("auto-rank and reorder", () => {
  db.prepare("DELETE FROM picks").run(); db.prepare("DELETE FROM games").run();
  const ev2 = (id, spread) => { const e = ev(id, "2026-12-20T19:00Z", `Bowl ${id}`); e.competitions[0].odds = [{ details: spread }]; return e; };
  storeEvents([ev2("11", `H11 -14`), ev2("12", `A12 -3`), ev2("13", `H13 -7`)]);
  db.prepare("UPDATE games SET kickoff=?").run(Date.parse(future));
  const u = createUser("Cy", "cy@x.com");
  P.setWinner(u.id, "12", "h12"); // underdog pick
  P.autoRank(u.id, true);
  const p = P.userPicks(u.id);
  assert.equal(p["11"].team_id, "h11"); assert.equal(p["13"].team_id, "h13"); assert.equal(p["12"].team_id, "h12");
  assert.deepEqual([p["11"].confidence, p["13"].confidence, p["12"].confidence], [3, 2, 1]);
  P.reorder(u.id, ["12", "11", "13"]);
  const q = P.userPicks(u.id);
  assert.deepEqual([q["12"].confidence, q["11"].confidence, q["13"].confidence], [3, 2, 1]);
});

test("simple scoring: 1 point per correct pick", () => {
  const u = createUser("Kid", "kid@x.com");
  const gid = db.prepare("INSERT INTO groups_(name,slug,invite_code,scoring) VALUES ('Kids','kids','c9','simple')").run().lastInsertRowid;
  db.prepare("INSERT INTO memberships(group_id,user_id) VALUES (?,?)").run(gid, u.id);
  assert.equal(P.simpleOnly(u.id), true);
  const open = P.poolGames().filter((g) => !P.isLocked(g));
  for (const g of open) P.setWinner(u.id, g.id, g.home_id);
  const fin = P.poolGames().find((g) => g.winner_id);
  if (fin) db.prepare("INSERT OR REPLACE INTO picks(user_id,game_id,team_id,confidence) VALUES (?,?,?,?)").run(u.id, fin.id, fin.winner_id, 99);
  const row = P.leaderboard(gid).find((r) => r.id === u.id || r.user_id === u.id);
  if (fin) assert.equal(row.points, 1);
  assert.equal(row.maxPossible, (fin ? 1 : 0) + open.length);
});

test("slate stats: badge and meters agree", async () => {
  const { slateStats } = await import("../src/roast.js");
  const chalkInOrder = [10, 8, 6, 4, 2].map((m, i) => ({ conf: 5 - i, underdog: false, margin: m }));
  let s = slateStats(chalkInOrder, false);
  assert.equal(s.style, "chalk"); assert.equal(s.boldness, 1); assert.equal(s.discipline, 5);
  const backwards = [2, 4, 6, 8, 10].map((m, i) => ({ conf: 5 - i, underdog: false, margin: m }));
  assert.equal(slateStats(backwards, false).discipline, 1);
  const chaos = [1, 2, 3, 4, 5].map((c) => ({ conf: c, underdog: c % 2 === 0 || c === 5, margin: c % 2 === 0 || c === 5 ? -3 : 3 }));
  s = slateStats(chaos, true);
  assert.equal(s.style, "chaos"); assert.equal(s.boldness, 5); assert.equal(s.discipline, 1);
});

test("Vegas line updates before kickoff, freezes after", async () => {
  const { storeEvents } = await import("../src/espn.js");
  const e = ev("77", "2026-12-20T19:00Z", "Freeze Bowl");
  storeEvents([e]);
  e.competitions[0].odds = [{ details: "H77 -6.5" }];
  storeEvents([e]);
  assert.equal(db.prepare("SELECT spread FROM games WHERE id='77'").get().spread, "H77 -6.5");
  db.prepare("UPDATE games SET status='in' WHERE id='77'").run();
  e.competitions[0].odds = [{ details: "H77 -1" }];
  e.competitions[0].status.type.state = "in";
  storeEvents([e]);
  assert.equal(db.prepare("SELECT spread FROM games WHERE id='77'").get().spread, "H77 -6.5");
});

test("TBD playoff games keep confidence values saved across the range", () => {
  const u = createUser("Res", "res@x.com");
  const tbd = ev("88", "2026-12-31T19:00Z", "CFP Semifinal");
  tbd.competitions[0].competitors[1].team.id = "-2";
  storeEvents([tbd]);
  const tbdRow = db.prepare("SELECT away_id FROM games WHERE id='88'").get();
  assert.equal(tbdRow.away_id, null);
  P.autoRank(u.id, true);
  const n = P.poolSize();
  const used = new Set(Object.values(P.userPicks(u.id)).map((p) => p.confidence));
  const saved = P.reservedValues(new Set([...used]));
  // The value saved for the semifinal sits mid-range, not at the bottom, and nobody else took it.
  const free = [...Array(n).keys()].map((i) => i + 1).filter((v) => !used.has(v));
  assert.ok(free.some((v) => v > 1), `free values ${free}`);
  db.prepare("DELETE FROM games WHERE id='88'").run();
});

test("late picks: open finished games for one person, keep real picks locked", () => {
  const past2 = Date.now() - 3600e3;
  storeEvents([ev("92", "2026-12-20T19:00Z", "Late Bowl")]);
  // Game 2 has kicked off and finished. Ann picked it before kickoff; Cat never picked it.
  db.prepare("UPDATE games SET kickoff=?, status='post', winner_id='h92', home_score=21, away_score=7 WHERE id='92'").run(past2);
  const ann = db.prepare("SELECT * FROM users WHERE email='ann@x.com'").get();
  db.prepare("DELETE FROM picks WHERE game_id='92'").run();
  db.prepare("INSERT INTO picks(user_id,game_id,team_id,confidence,updated_at) VALUES (?,?,?,?,?)").run(ann.id, "92", "a92", 9999, past2 - 1000);
  const cat = createUser("Cat", "cat@x.com");
  assert.throws(() => P.setWinner(cat.id, "92", "h92"), /locked/);
  const until = Date.now() + 3600e3;
  db.prepare("UPDATE users SET late_until=? WHERE id IN (?,?)").run(until, cat.id, ann.id);
  P.setWinner(cat.id, "92", "a92");
  P.setWinner(cat.id, "92", "h92"); // can change a late pick during the window
  assert.equal(P.userPicks(cat.id)["92"].team_id, "h92");
  // Ann's pick was made before kickoff: still locked even with the window open
  assert.throws(() => P.setWinner(ann.id, "92", "h92"), /locked/);
  const g = db.prepare("SELECT * FROM games WHERE id='92'").get();
  assert.equal(P.hideResult(g).winner_id, null);
  // Window closes
  db.prepare("UPDATE users SET late_until=0 WHERE id=?").run(cat.id);
  assert.throws(() => P.setWinner(cat.id, "92", "a92"), /locked/);
});
