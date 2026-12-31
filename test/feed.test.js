import { test } from "node:test";
import assert from "node:assert/strict";
process.env.DB_PATH = ":memory:";
process.env.NODE_ENV = "test";
const { db, kv } = await import("../src/db.js");
const { createUser } = await import("../src/auth.js");
const { feedAddress } = await import("../src/feed.js");
const { app } = await import("../src/server.js");

test("widget feed: own numbers only, read-only, not a login", async (t) => {
  const now = Date.now();
  const game = (id, status, winner, kickoff) => db.prepare("INSERT INTO games(id,name,kickoff,status,home_id,away_id,winner_id) VALUES (?,?,?,?,?,?,?)").run(id, `Bowl ${id}`, kickoff, status, `h${id}`, `a${id}`, winner);
  game("1", "post", "h1", now - 9e7); game("2", "post", "a2", now - 8e7); game("3", "in", null, now - 1e6); game("4", "pre", null, now + 9e7);
  const [me, ann, bob] = [["Zed", "zed@x.com"], ["Annabel", "ann@x.com"], ["Bobby", "bob@x.com"]].map((a) => createUser(...a));
  const pick = (u, g, team, c) => db.prepare("INSERT INTO picks VALUES (?,?,?,?,1)").run(u.id, g, team, c);
  pick(me, "1", "h1", 4); pick(me, "2", "h2", 3); pick(me, "3", "h3", 2);
  pick(ann, "1", "h1", 1); pick(ann, "2", "h2", 4);
  pick(bob, "1", "a1", 1); pick(bob, "2", "a2", 4);
  const group = (name, scoring, users) => {
    const id = db.prepare("INSERT INTO groups_(name,slug,invite_code,scoring) VALUES (?,?,?,?)").run(name, name, name, scoring).lastInsertRowid;
    for (const u of users) db.prepare("INSERT INTO memberships(group_id,user_id) VALUES (?,?)").run(id, u.id);
    return id;
  };
  const a = group("A", "confidence", [me, ann]); group("B", "simple", [me, ann, bob]); group("C", "confidence", [me, bob]); group("D", "simple", [ann, bob]); group("E", "simple", [me]);
  // The last page view was on an earlier day, so its ranks are "yesterday's".
  kv.set(`ranks:${a}`, JSON.stringify({ date: "2020-01-01", ranks: { [me.id]: 2, [ann.id]: 1 }, prev: {} }));
  kv.set("last_sync", "2026-12-31T13:00:00.000Z");

  const address = feedAddress(me.id);
  assert.equal(feedAddress(me.id), address);
  const id = address.split("/feed/")[1];
  assert.ok(id.length >= 43);
  const server = app.listen(0); t.after(() => server.close());
  const get = (p) => fetch(`http://127.0.0.1:${server.address().port}${p}`, { redirect: "manual" });
  const changes = () => db.prepare("SELECT total_changes() n").get().n;
  const before = changes();

  const res = await get(`/feed/${id}`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /application\/json/);
  assert.equal(res.headers.get("set-cookie"), null);
  const text = await res.text();
  assert.doesNotMatch(text, /Annabel|Bobby|Zed|@|h1|Bowl/);
  assert.deepEqual(JSON.parse(text), {
    synced: "2026-12-31T13:00:00.000Z", final: 2, total: 4, live: true,
    groups: [
      { name: "A", scoring: "confidence", rank: 1, tied: false, players: 2, points: 4, correct: 1, wrong: 1, max: 7, behind: 0, ahead: 3, move: 1 },
      { name: "B", scoring: "simple", rank: 1, tied: true, players: 3, points: 1, correct: 1, wrong: 1, max: 3, behind: 0, ahead: 0, move: 0 },
      { name: "C", scoring: "confidence", rank: 1, tied: true, players: 2, points: 4, correct: 1, wrong: 1, max: 7, behind: 0, ahead: 0, move: 0 },
      { name: "E", scoring: "simple", rank: 1, tied: false, players: 1, points: 1, correct: 1, wrong: 1, max: 3, behind: 0, ahead: 0, move: 0 },
    ],
  });

  // Not a login key, and a login key is not a feed id.
  const k = await get(`/k/${id}`);
  assert.equal(k.status, 404); assert.equal(k.headers.get("set-cookie"), null);
  assert.equal((await get(`/feed/${me.login_key}`)).status, 404);
  assert.equal((await get("/feed/nope")).status, 404);
  assert.equal(changes(), before);

  // Behind the leader once Ann's upset pick lands.
  db.prepare("UPDATE games SET winner_id='h2' WHERE id='2'").run();
  db.prepare("UPDATE games SET winner_id='a1' WHERE id='1'").run();
  const g = (await (await get(`/feed/${id}`)).json()).groups[0];
  assert.deepEqual([g.rank, g.points, g.behind, g.ahead, g.move], [2, 3, 1, 0, 0]);

  const next = feedAddress(me.id, true);
  assert.notEqual(next, address);
  assert.equal((await get(`/feed/${id}`)).status, 404);
});
