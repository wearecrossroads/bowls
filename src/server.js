import express from "express";
import cookieParser from "cookie-parser";
import { db, kv } from "./db.js";
import { layout, esc, gameCard, ICON, identityCard } from "./views.js";
import * as auth from "./auth.js";
import { poolGames, userPicks, isLocked, lateOpen, hideResult, lockedFor, setWinner, setConfidence, setTiebreaker, leaderboard, gamePicks, PickError, autoRank, reorder, favoriteId, simpleOnly, groupScoring } from "./picks.js";
import { feedFor, rankSnapshot } from "./feed.js";
import { startBackups } from "./backup.js";
import { syncFromEspn } from "./espn.js";
import { buildReminders, maybeSendReminders, remindersOn } from "./remind.js";
import { roastGroup, latestRoasts, roastsEnabled, schedulePickRoast, catchUpPickRoasts, latestPickRoast, roastPicks, pickSlate } from "./roast.js";

const app = express();
app.set("trust proxy", 1);
app.use(express.static("public", { maxAge: "1h" }));
// Phone widget feed. Sits ahead of the cookie and session code, so it never signs anyone in.
app.get("/feed/:id", (req, res) => {
  const feed = feedFor(req.params.id);
  res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex" });
  if (!feed) return res.status(404).json({ error: "Not found" });
  res.json(feed);
});
app.use(express.urlencoded({ extended: false, limit: "20kb" }));
app.use(express.json({ limit: "20kb" }));
app.use(cookieParser());
app.use(auth.loadUser);

const FLASH = { saved: "Saved ✓", invite: "New invite link made. The old one no longer works.", synced: "Synced with ESPN ✓", excluded: "Game updated ✓", deleted: "Group deleted.", kid: "Kid added ✓" };
function pickBanner(user) {
  if (!user) return null;
  const mine = userPicks(user.id);
  const open = poolGames().filter((g) => !lockedFor(g, mine[g.id], user.late_until));
  const unpicked = open.filter((g) => !mine[g.id] && g.home_id && g.away_id);
  if (!unpicked.length) return null;
  const upcoming = unpicked.filter((g) => !isLocked(g));
  return { count: unpicked.length, next: upcoming.length ? Math.min(...upcoming.map((g) => g.kickoff)) : user.late_until };
}
const page = (res, opts, status = 200) => {
  const req = res.req;
  const flash = opts.flash || FLASH[req.query?.msg];
  let progress = null, boardHref = null;
  if (opts.user) {
    const games = poolGames();
    progress = { done: Object.keys(userPicks(opts.user.id)).filter((id) => games.find((g) => g.id === id)).length, total: games.length };
    const first = db.prepare("SELECT g.slug FROM memberships m JOIN groups_ g ON g.id=m.group_id WHERE m.user_id=? ORDER BY m.joined_at LIMIT 1").get(opts.user.id);
    if (first) boardHref = `/g/${first.slug}`;
  }
  res.status(status).type("html").send(layout({ ...opts, flash, banner: opts.user ? pickBanner(opts.user) : null, path: req.path, progress, boardHref }));
};
const needUser = (req, res, next) => (req.user ? next() : res.redirect("/login"));
const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "group";
const membership = (gid, uid) => db.prepare("SELECT * FROM memberships WHERE group_id=? AND user_id=?").get(gid, uid);
const isCommish = (req, g) => req.user?.is_admin || membership(g.id, req.user?.id)?.role === "commissioner";

// ---------- Home ----------
app.get("/", (req, res) => {
  if (!req.user) {
    return page(res, { title: "Welcome", body: `<section class="hero">
      <span class="kick">Family bowl pool · 2026–27 season</span>
      <h1>Bowl <em>Madness</em></h1>
      <p class="dek">Pick every bowl game. Bet your confidence. Get roasted when you're wrong.</p>
      <div class="stub"><div class="a"><b>Admit one</b><span>Every bowl game · Dec. 15 on</span></div><div class="b">NO. 001</div></div>
      <p>Got an invite link from your group? Open it to join. Already in? <a href="/login">Sign in</a>.</p></section>` });
  }
  const groups = db.prepare("SELECT g.*, m.role FROM memberships m JOIN groups_ g ON g.id=m.group_id WHERE m.user_id=? ORDER BY g.name").all(req.user.id);
  const cards = groups.map((g) => {
    const board = leaderboard(g.id);
    const me = board.find((r) => r.id === req.user.id);
    return `<a class="gcard" href="/g/${esc(g.slug)}"><span class="rankbig">#${me?.rank ?? "-"}</span><h3>${esc(g.name)}</h3>
      <span>${board.length} players · ${me?.points ?? 0} pts</span>
      ${g.prize ? `<span class="prize">🏆 ${esc(g.prize)}</span>` : ""}</a>`;
  }).join("");
  const games = poolGames();
  const mine = Object.keys(userPicks(req.user.id)).length;
  const open = games.filter((g) => !isLocked(g)).length;
  page(res, { title: "Groups", user: req.user, body: `
    <section class="cta"><div><b>${mine}/${games.length}</b> games picked · ${open} still open</div><a class="btn" href="/picks">Make picks</a></section>
    <h2>Your groups</h2><div class="grid">${cards || `<p class="muted">You're not in a group yet. Ask for an invite link.</p>`}</div>
    ${req.user.is_admin ? `<h2>Start a group</h2><form method="post" action="/groups" class="inline">
      <input name="name" placeholder="Family, Staff, The Boys..." required maxlength="40"><button class="btn">Create</button></form>` : ""}` });
});

app.post("/groups", needUser, (req, res) => {
  if (!req.user.is_admin && process.env.ANYONE_CAN_CREATE_GROUPS !== "true") return res.status(403).send("Only admins can create groups");
  const name = String(req.body.name || "").trim().slice(0, 40);
  if (!name) return res.redirect("/");
  let slug = slugify(name), i = 1;
  while (db.prepare("SELECT 1 FROM groups_ WHERE slug=?").get(slug)) slug = `${slugify(name)}-${++i}`;
  const info = db.prepare("INSERT INTO groups_(name,slug,invite_code,created_by) VALUES (?,?,?,?)").run(name, slug, auth.token(9), req.user.id);
  db.prepare("INSERT INTO memberships(group_id,user_id,role) VALUES (?,?,'commissioner')").run(info.lastInsertRowid, req.user.id);
  res.redirect(`/g/${slug}/settings`);
});

// ---------- Join + sign in ----------
app.get("/join/:code", (req, res) => {
  const g = db.prepare("SELECT * FROM groups_ WHERE invite_code=?").get(req.params.code);
  if (!g) return page(res, { title: "Not found", user: req.user, body: `<p>That invite link isn't valid anymore. Ask for a new one.</p>` }, 404);
  if (req.user) {
    return page(res, { title: `Join ${g.name}`, user: req.user, body: `<section class="panel"><h1>Join ${esc(g.name)}</h1>
      <p>Your picks count in every group you're in.</p>
      <form method="post"><button class="btn">Join ${esc(g.name)}</button></form></section>` });
  }
  page(res, { title: `Join ${g.name}`, body: `<section class="panel"><h1>You're invited to ${esc(g.name)}</h1>
    ${g.prize ? `<p class="prize">🏆 ${esc(g.prize)}</p>` : ""}
    <form method="post" class="stack">
      <label>Your name (what the roasts will call you)<input name="name" required maxlength="40" autocomplete="name"></label>
      <label>Email<input name="email" type="email" required autocomplete="email"></label>
      <button class="btn">Join and start picking</button></form></section>` });
});

app.post("/join/:code", async (req, res) => {
  const g = db.prepare("SELECT * FROM groups_ WHERE invite_code=?").get(req.params.code);
  if (!g) return res.redirect("/");
  let user = req.user;
  if (!user) {
    const email = String(req.body.email || "").trim().toLowerCase();
    const name = String(req.body.name || "").trim();
    if (!email.includes("@") || !name) return res.redirect(req.originalUrl);
    const existing = db.prepare("SELECT * FROM users WHERE email=?").get(email);
    if (existing) {
      // Don't sign someone in just because they typed an email. Send a link instead.
      db.prepare("INSERT OR IGNORE INTO memberships(group_id,user_id) VALUES (?,?)").run(g.id, existing.id);
      const sent = await auth.sendMagicLink(existing).catch(() => false);
      return page(res, { title: "Check your email", body: `<section class="panel"><h1>You already have an account</h1>
        <p>${sent ? "We emailed you a sign-in link." : "Use your personal login link to sign in, or ask the commissioner to resend it."} You've been added to ${esc(g.name)}.</p></section>` });
    }
    user = auth.createUser(name, email);
    auth.startSession(res, user.id);
  }
  db.prepare("INSERT OR IGNORE INTO memberships(group_id,user_id) VALUES (?,?)").run(g.id, user.id);
  res.redirect("/picks?welcome=1");
});

app.get("/login", (req, res) => page(res, { title: "Sign in", body: `<section class="panel"><h1>Sign in</h1>
  ${auth.emailEnabled()
    ? `<form method="post" class="stack"><label>Email<input name="email" type="email" required></label><button class="btn">Email me a link</button></form>`
    : `<p>Open the personal login link you saved when you joined. Lost it? Ask your commissioner.</p>`}</section>` }));

app.post("/login", async (req, res) => {
  const user = db.prepare("SELECT * FROM users WHERE email=?").get(String(req.body.email || "").trim().toLowerCase());
  if (user) await auth.sendMagicLink(user).catch((e) => console.error(e));
  page(res, { title: "Check your email", body: `<section class="panel"><h1>Check your email</h1><p>If that address is in a group, a sign-in link is on its way.</p></section>` });
});

// GET only shows a button. Work email scanners open links automatically; only a real tap (POST) signs in.
app.get("/auth/:t", (req, res) => {
  if (!auth.magicLinkValid(req.params.t)) return page(res, { title: "Expired", body: `<p>That link expired. <a href="/login">Get a new one</a>.</p>` }, 400);
  page(res, { title: "Sign in", body: `<section class="panel"><h1>Almost in</h1><form method="post"><button class="btn big">Sign me in</button></form></section>` });
});
app.post("/auth/:t", (req, res) => {
  const uid = auth.consumeMagicLink(req.params.t);
  if (!uid) return page(res, { title: "Expired", body: `<p>That link expired. <a href="/login">Get a new one</a>.</p>` }, 400);
  auth.startSession(res, uid);
  res.redirect("/");
});

app.get("/k/:key", (req, res) => {
  const user = db.prepare("SELECT * FROM users WHERE login_key=?").get(req.params.key);
  if (!user) return page(res, { title: "Not found", body: `<p>That login link isn't valid.</p>` }, 404);
  auth.startSession(res, user.id);
  res.redirect("/");
});

const familyOnlyUser = (uid) => { const r = db.prepare("SELECT g.family FROM memberships m JOIN groups_ g ON g.id=m.group_id WHERE m.user_id=?").all(uid); return r.length > 0 && r.every((x) => x.family); };
const kidsOf = (uid) => db.prepare("SELECT * FROM users WHERE parent_id=? ORDER BY name").all(uid);
const ownsKid = (req, id) => db.prepare("SELECT * FROM users WHERE id=? AND parent_id=?").get(id, req.user.id);
const backBar = (req) => { const p = auth.backUser(req); return p ? `<form method="post" action="/kids/back" class="savelink"><p>Picking as <b>${esc(req.user.name)}</b>.</p><button class="btn">Switch back to ${esc(p.name)}</button></form>` : ""; };

app.get("/me", needUser, (req, res) => {
  const kids = kidsOf(req.user.id);
  const myGroups = db.prepare("SELECT g.* FROM memberships m JOIN groups_ g ON g.id=m.group_id WHERE m.user_id=? ORDER BY g.name").all(req.user.id);
  const kidGroups = (k) => db.prepare("SELECT g.name FROM memberships m JOIN groups_ g ON g.id=m.group_id WHERE m.user_id=? ORDER BY g.name").all(k.id).map((g) => esc(g.name)).join(", ") || "no group yet";
  page(res, { title: "Me", user: req.user, body: `${backBar(req)}<section class="panel"><h1>${esc(req.user.name)}</h1>
  ${req.user.parent_id ? "" : `<p>Your personal login link. Save it or text it to yourself to sign in on another device. Don't share it.</p>
  <p><button class="btn ghost" data-copy="${esc(auth.loginLink(req.user))}">Copy my login link</button></p>`}
  <form method="post" action="/me/name" class="inline"><input name="name" value="${esc(req.user.name)}" maxlength="40"><button class="btn ghost">Rename</button></form>
  ${req.user.parent_id ? "" : `<form method="post" action="/me/remind" class="inline"><label><input type="checkbox" name="on" value="1" ${req.user.remind_off ? "" : "checked"} onchange="this.form.submit()"> Email me the night before games I haven't picked</label></form>`}
  ${req.user.parent_id ? "" : `<form method="post" action="/logout"><button class="btn ghost">Sign out</button></form>`}</section>
  ${req.user.parent_id ? "" : `<section class="panel" id="kids"><h2>Kids</h2>
  <p class="muted">Kids don't need an email. Add them here, then tap "Pick as" to hand them your phone, or copy their link to open on a tablet.</p>
  ${kids.length ? `<ul class="members">${kids.map((k) => `<li><b>${esc(k.name)}</b> <span class="muted">${kidGroups(k)}</span>
    <form method="post" action="/kids/${k.id}/switch" class="inline"><button class="btn tiny">Pick as ${esc(k.name)}</button></form>
    <button class="btn tiny ghost" data-copy="${esc(auth.loginLink(k))}">Copy tablet link</button>
    <form method="post" action="/kids/${k.id}/remove" class="inline"><button class="btn tiny ghost" name="confirm" value="yes">Remove</button></form></li>`).join("")}</ul>` : ""}
  ${myGroups.length ? `<form method="post" action="/kids" class="stack">
    <label>Kid's name<input name="name" maxlength="40" required placeholder="Jack"></label>
    <label>Group<select name="group">${myGroups.map((g) => `<option value="${g.id}">${esc(g.name)}</option>`).join("")}</select></label>
    <button class="btn">Add kid</button></form>` : `<p class="muted">Join a group first, then add kids to it.</p>`}</section>`}` });
});
app.post("/kids", needUser, (req, res) => {
  if (req.user.parent_id) return res.redirect("/me");
  const name = String(req.body.name || "").trim();
  const gid = Number(req.body.group);
  if (!name || !membership(gid, req.user.id)) return res.redirect("/me#kids");
  const kid = auth.createKid(req.user.id, name);
  db.prepare("INSERT INTO memberships(group_id,user_id) VALUES (?,?)").run(gid, kid.id);
  res.redirect("/me?msg=kid#kids");
});
app.post("/kids/:id/switch", needUser, (req, res) => {
  const kid = ownsKid(req, req.params.id); if (!kid) return res.redirect("/me");
  auth.switchToKid(req, res, kid.id);
  res.redirect("/picks");
});
app.post("/kids/back", needUser, (req, res) => { auth.switchBack(req, res); res.redirect("/me#kids"); });
app.post("/kids/:id/remove", needUser, (req, res) => {
  const kid = ownsKid(req, req.params.id);
  if (kid && req.body.confirm === "yes") db.prepare("DELETE FROM users WHERE id=?").run(kid.id);
  res.redirect("/me#kids");
});
app.post("/me/remind", needUser, (req, res) => {
  db.prepare("UPDATE users SET remind_off=? WHERE id=?").run(req.body.on === "1" ? 0 : 1, req.user.id);
  res.redirect("/me?msg=saved");
});
app.post("/me/name", needUser, (req, res) => {
  const n = String(req.body.name || "").trim().slice(0, 40);
  if (n) db.prepare("UPDATE users SET name=? WHERE id=?").run(n, req.user.id);
  res.redirect("/me?msg=saved");
});
app.post("/logout", (req, res) => { auth.endSession(req, res); res.redirect("/"); });

// ---------- Picks ----------
app.get("/picks", needUser, (req, res) => {
  const games = poolGames();
  const picks = userPicks(req.user.id);
  const n = games.length;
  const title = games.find((g) => g.is_title);
  const simple = simpleOnly(req.user.id);
  const familyOnly = familyOnlyUser(req.user.id);
  const dayOf = (g) => new Date(g.kickoff).toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "long", month: "short", day: "numeric" });
  const days = [];
  for (const g of games) { const d = dayOf(g); if (days.at(-1)?.d !== d) days.push({ d, games: [] }); days.at(-1).games.push(g); }
  const items = days.map(({ d, games: dg }) => `<section class="day"><h3><span>${esc(d.replace(",", "").replace(/(\w+) (\w+) (\d+)/, "$1, $2. $3"))}</span>${dg.some((x) => x.is_cfp) ? `<b class="pill">Playoff</b>` : `<small>${dg.length} game${dg.length > 1 ? "s" : ""}</small>`}</h3>
    <div class="slate">${dg.map((g) => {
      const late = lateOpen(g, picks[g.id], req.user.late_until);
      return gameCard(late ? hideResult(g) : g, picks[g.id], n, late ? false : isLocked(g), favoriteId(g), simple, !!req.user.parent_id || familyOnly);
    }).join("")}</div></section>`).join("");
  const lateOn = req.user.late_until > Date.now();
  page(res, { title: "My Picks", user: req.user, wide: true, body: `<div class="pickspage">${backBar(req)}
    ${lateOn ? `<section class="savelink"><h2>Late picks are open for you</h2>
      <p>You can pick games that already happened, until <time data-ts="${req.user.late_until}"></time>. Scores are hidden on this page. To stay spoiler-free, don't open the group page or standings until you're done.</p></section>` : ""}
    ${req.query.welcome ? `<section class="savelink"><h2>You're in! Save your login link</h2>
      <p>This link signs you in on any device. There's no password, so text it to yourself now.</p>
      <div class="actions"><a class="btn" href="sms:?&body=${encodeURIComponent("My Bowl Madness login: " + auth.loginLink(req.user))}">💬 Text it to me</a>
      <button class="btn ghost" data-copy="${esc(auth.loginLink(req.user))}">Copy link</button></div>
      ${simple ? `<p class="muted">How it works: tap the team you think will win each game. Every right pick is 1 point.</p>` : `<p class="muted">How it works: pick a winner in every game, then rank them. Your surest pick gets ${n} points, your coin flip gets 1. In a hurry? Tap <b>Auto-pick favorites</b> below, then change the ones your gut disagrees with.</p>`}</section>` : ""}
    <div class="extras">${(() => {
      const pr = latestPickRoast(req.user.id);
      const slate = pickSlate(req.user.id);
      if (pr) return `<section class="mine"><div class="minehead"><span>${ICON.flame} YOUR PICKS, ROASTED</span>${req.user.parent_id ? "" : `<button type="button" class="linkish" data-roastme>Re-roast</button>`}</div><div id="myroast">${identityCard(req.user.name, pr, { simple, family: familyOnly })}</div>
        <p class="muted small">Your group sees a no-spoilers preview of this right now. The full report opens to them at the first kickoff, and anything about a game that hasn't started stays hidden until it kicks off.</p></section>`;
      if (!roastsEnabled()) return "";
      return `<section class="roastcard quiet mine"><div class="rhead">${ICON.flame}<b>YOUR PICKS, ROASTED</b></div><div id="myroast"><p>${slate.complete ? "Your roast is cooking. Check back in a minute." : `Finish all ${slate.games.length} open games and you get a scouting report on your picks. It won't be gentle.`} ${slate.picked.length >= 3 && !req.user.parent_id ? `<button type="button" class="linkish" data-roastme>Roast me now</button>` : ""}</p></div></section>`;
    })()}
    ${req.user.parent_id ? "" : `<section class="tb"><label for="tiebreaker"><b>Tiebreaker</b>Total points in the ${title ? esc(title.name) : "title game"}</label>
        <input id="tiebreaker" type="number" inputmode="numeric" min="0" max="200" placeholder="52" value="${req.user.tiebreaker ?? ""}" ${title && isLocked(title) ? "disabled" : ""}></section>`}</div>
    ${simple ? `<p class="howto big">Tap the team you think will win. Every right pick is 1 point!</p>` : `<section class="quick">
      <button class="btn big" data-autorank="1">${ICON.bolt}Auto-pick favorites</button>
      <a class="btn ghost" href="/picks/rank">Drag to rank</a>
    </section>
    <p class="muted howto">Tap a team to pick it. The yellow number is your confidence: ${n} for your surest pick, 1 for a coin flip, each number once. <button type="button" class="linkish" data-autorank="0">Re-rank my picks by ${familyOnly ? "what the experts think" : "the Vegas line"}</button></p>`}
    ${items || `<p class="muted">No games loaded yet. The schedule syncs from ESPN every few minutes.</p>`}</div>` });
});

app.get("/picks/rank", needUser, (req, res) => {
  const games = poolGames();
  const byId = Object.fromEntries(games.map((g) => [g.id, g]));
  const picks = Object.values(userPicks(req.user.id)).filter((p) => byId[p.game_id]).sort((a, b) => b.confidence - a.confidence);
  const open = picks.filter((p) => !lockedFor(byId[p.game_id], p, req.user.late_until));
  const locked = picks.filter((p) => lockedFor(byId[p.game_id], p, req.user.late_until));
  const row = (p, canMove) => {
    const g = byId[p.game_id];
    const side = p.team_id === g.home_id ? "home" : "away";
    const other = side === "home" ? "away" : "home";
    const fav = favoriteId(g);
    return `<li class="rrow ${canMove ? "" : "locked"}" data-id="${esc(g.id)}" style="--tc:${esc(g[side + "_color"])}">
      <span class="rval">${p.confidence}</span>
      ${g[side + "_logo"] ? `<img src="${esc(g[side + "_logo"])}" alt="">` : ""}
      <span class="rtxt"><b>${esc(g[side + "_name"])}</b>${fav && fav !== p.team_id ? ` <span class="dog">🐶 upset</span>` : ""}<small>over ${esc(g[other + "_name"])} · ${esc(g.name)}</small></span>
      ${canMove ? `<span class="rbtns"><button type="button" data-up>▲</button><button type="button" data-down>▼</button></span><span class="handle">⠿</span>` : `<span>🔒</span>`}</li>`;
  };
  page(res, { title: "Rank my picks", user: req.user, body: `
    <h1>Rank your picks</h1><p class="muted">Top = most confident = most points. Drag the handle or use the arrows, then save.</p>
    ${open.length ? `<ol id="ranklist" class="ranklist">${open.map((p) => row(p, true)).join("")}</ol>
      <div class="savebar"><a class="btn ghost" href="/picks">Back</a><button class="btn" id="saveorder">Save order</button></div>` : `<p>No open picks to rank yet. <a href="/picks">Make some picks</a>.</p>`}
    ${locked.length ? `<h2>Locked</h2><ol class="ranklist">${locked.map((p) => row(p, false)).join("")}</ol>` : ""}
    <script src="/sortable.min.js"></script>` });
});

const apiGuard = (req, res, next) => (req.get("x-bp") === "1" && req.user ? next() : res.status(403).json({ error: "Sign in again" }));
const apiWrap = (fn) => (req, res) => {
  try { fn(req); schedulePickRoast(req.user.id); res.json({ ok: true, picks: userPicks(req.user.id) }); }
  catch (e) { if (e instanceof PickError) res.status(400).json({ error: e.message }); else { console.error(e); res.status(500).json({ error: "Server error" }); } }
};
app.post("/api/pick", apiGuard, apiWrap((req) => setWinner(req.user.id, String(req.body.gameId), String(req.body.teamId))));
app.post("/api/confidence", apiGuard, apiWrap((req) => setConfidence(req.user.id, String(req.body.gameId), req.body.value)));
app.post("/api/roast-me", apiGuard, async (req, res) => {
  if (req.user.parent_id) return res.status(403).json({ error: "Ask a grown-up to re-roast." });
  // Cap re-roasts so one bored player can't run up the API bill: 5 cards a day per person.
  const today = db.prepare("SELECT COUNT(*) n FROM pick_roasts WHERE user_id=? AND created_at > ?").get(req.user.id, Date.now() - 24 * 3600e3).n;
  if (today >= 5 && !req.user.is_admin) return res.status(429).json({ error: "That's 5 roasts today. The roaster needs a break. Try again tomorrow." });
  try {
    const card = await roastPicks(req.user.id, { force: true });
    if (!card) return res.status(400).json({ error: "Make at least 3 picks first" });
    res.json({ ok: true, html: identityCard(req.user.name, latestPickRoast(req.user.id), { simple: simpleOnly(req.user.id), family: familyOnlyUser(req.user.id) }) });
  } catch (e) { console.error(e); res.status(500).json({ error: "The roaster is busy. Try again in a minute." }); }
});
app.post("/api/autorank", apiGuard, apiWrap((req) => autoRank(req.user.id, !!req.body.fill)));
app.post("/api/order", apiGuard, apiWrap((req) => reorder(req.user.id, req.body.gameIds)));
app.post("/api/tiebreaker", apiGuard, apiWrap((req) => setTiebreaker(req.user.id, req.body.value)));

// ---------- Group ----------
function loadGroup(req, res) {
  const g = db.prepare("SELECT * FROM groups_ WHERE slug=?").get(req.params.slug);
  if (!g || (!membership(g.id, req.user.id) && !req.user.is_admin)) { page(res, { title: "Not found", user: req.user, body: "<p>Group not found.</p>" }, 404); return null; }
  return g;
}

function movement(groupId, board) {
  const snap = rankSnapshot(groupId);
  snap.ranks = Object.fromEntries(board.map((r) => [r.id, r.rank]));
  kv.set(`ranks:${groupId}`, JSON.stringify(snap));
  return (uid) => (snap.prev[uid] ? snap.prev[uid] - snap.ranks[uid] : 0);
}

app.get("/g/:slug", needUser, (req, res) => {
  const g = loadGroup(req, res); if (!g) return;
  const board = leaderboard(g.id);
  const move = movement(g.id, board);
  const roasts = latestRoasts(g.id);
  const games = poolGames();
  if (games.some((x) => isLocked(x))) {
    for (const r of board) if (!roasts.byUser[r.id]) { const pr = latestPickRoast(r.id); if (pr) roasts.byUser[r.id] = pr.text; }
  }
  const finals = games.filter((x) => x.status === "post").length;
  const lastFinal = games.filter((x) => x.status === "post").sort((a, b) => b.kickoff - a.kickoff)[0];
  const arrow = (r) => { const m = move(r.id); return m > 0 ? `<span class="up">▲ ${m}</span>` : m < 0 ? `<span class="down">▼ ${-m}</span>` : ""; };
  const dots = (r) => r.recent.length ? `<span class="dots" aria-label="Last ${r.recent.length} results">${r.recent.map((d) => `<i class="${d}"></i>`).join("")}</span>` : "";
  const podium = board.length >= 3 && finals > 0 ? `<section class="podium">${[board[1], board[0], board[2]].map((r, i) => `<div class="pod p${[2, 1, 3][i]} ${r.id === req.user.id ? "me" : ""}">
      ${i === 1 ? `<span class="crown">${ICON.crown}</span>` : ""}<span class="pr">${r.rank}</span><span class="pn">${esc(r.name)}</span><span class="pp">${r.points} pts</span></div>`).join("")}</section>` : "";
  const rows = board.map((r) => `<div class="prow ${r.busted ? "busted" : ""} ${r.id === req.user.id ? "me" : ""}">
    <span class="rk">${r.rank}</span>
    <div class="who"><span class="nm">${esc(r.name)}${r.id === req.user.id ? ` <small>(you)</small>` : ""}${r.role === "commissioner" ? ` <small>commish</small>` : ""} ${arrow(r)}</span>
      ${roasts.byUser[r.id] ? `<span class="roast">${esc(roasts.byUser[r.id])}</span>` : dots(r)}</div>
    <span class="pts">${r.points}<small>${r.correct}-${r.wrong}</small></span><span class="max">${r.maxPossible}</span></div>`).join("");
  const graveyard = board.filter((r) => r.busted);
  const live = games.filter((x) => x.status === "in");
  const locked = games.filter((x) => isLocked(x) && x.status !== "in").slice(-8).reverse();
  const splitCard = (x) => {
    const p = gamePicks(g.id, x.id);
    const away = p.filter((q) => q.team_id === x.away_id), home = p.filter((q) => q.team_id === x.home_id);
    const tot = away.length + home.length || 1;
    const pct = (l) => Math.round((l.length / tot) * 100);
    const who = (list) => list.map((q) => `${esc(q.name)}${g.scoring === "simple" ? "" : ` <small>${q.confidence}</small>`}`).join(", ") || "nobody";
    return `<article class="split"><div class="ghead"><span class="bowl">${esc(x.name)}</span><span class="when">${esc(x.status_detail)}</span></div>
      <div class="bar"><span style="width:${pct(away)}%;background:${esc(x.away_color)}"></span><span style="width:${pct(home)}%;background:${esc(x.home_color)}"></span></div>
      <div class="sides"><div><b>${esc(x.away_abbr)}${x.away_score != null ? ` ${x.away_score}` : ""}</b> <em>${pct(away)}%</em><br>${who(away)}</div><div><b>${esc(x.home_abbr)}${x.home_score != null ? ` ${x.home_score}` : ""}</b> <em>${pct(home)}%</em><br>${who(home)}</div></div></article>`;
  };
  const lockedHtml = locked.map(splitCard).join("");
  const liveHtml = live.map(splitCard).join("");
  const hasCfp = games.some((x) => x.is_cfp);
  page(res, { title: g.name, user: req.user, body: `
    <section class="ghero"><span class="kicker">Standings · ${finals} of ${games.length} final</span><h1>${esc(g.name)}</h1>
      <div class="meta">${g.prize ? `<span class="prize">PRIZE: ${esc(g.prize)}</span>` : `<span>Playing for bragging rights</span>`}<span>${board.length} player${board.length === 1 ? "" : "s"}</span></div>
      <div class="actions"><a class="btn" href="/picks">Make my picks</a><button class="btn ghost" data-copy="${esc(auth.baseUrl())}/join/${esc(g.invite_code)}">Copy invite link</button>
      ${isCommish(req, g) ? `<a class="btn ghost" href="/g/${esc(g.slug)}/settings">Settings</a>` : ""}</div></section>
    ${liveHtml ? `<section class="livenow" data-live><h2><span class="dot"></span>Live now</h2><p class="muted small">Scores refresh every minute.</p>${liveHtml}</section>` : ""}
    ${hasCfp ? `<p><a class="btn ghost" href="/g/${esc(g.slug)}/bracket">Playoff bracket</a></p>` : ""}
    ${roasts.recaps[0] ? `<section class="roastcard"><div class="rhead">${ICON.flame}<b>THE ROAST</b>${lastFinal ? `<span>AFTER ${esc(lastFinal.name.toUpperCase())}</span>` : ""}</div><p>${esc(roasts.recaps[0].text)}</p></section>`
      : `<section class="roastcard quiet"><div class="rhead">${ICON.flame}<b>THE ROAST</b></div><p>Warming up. The first roast drops when the first game goes final.</p></section>`}
    ${roasts.headlines.length ? `<section class="breaking"><b>BREAKING</b><div class="crawl"><span>${roasts.headlines.map((h) => esc(h.text)).join("  •  ")}</span></div></section>` : ""}
    ${podium}
    <section class="lb"><div class="lbh"><span>#</span><span>PLAYER</span><span>PTS</span><span>MAX</span></div>${rows}</section>
    <p class="muted small">MAX is the most points someone can still reach. Faded rows can't catch the leader anymore.</p>
    ${graveyard.length ? `<section class="grave"><div class="rhead">${ICON.tomb}<b>THE GRAVEYARD</b></div><p>Can't catch the leader anymore: ${graveyard.map((r) => `<b>${esc(r.name)}</b>`).join(", ")}. Rest in peace${g.scoring === "simple" ? "" : ", sweet confidence points"}.</p></section>` : ""}
    ${(() => {
      const cards = board.map((r) => ({ r, pr: latestPickRoast(r.id) })).filter((x) => x.pr?.card);
      const first = games.find((x) => !isLocked(x));
      const started = games.some((x) => isLocked(x));
      // A card can name games that haven't kicked off. Hide any part that mentions a team still open.
      const nameList = (list) => list.flatMap((x) => [x.home_name, x.away_name])
        .filter((nm) => nm && nm.length > 2).flatMap((nm) => (/ St$/.test(nm) ? [nm, nm.replace(/ St$/, " State")] : [nm]));
      const matcher = (names) => (t) => names.some((nm) => new RegExp(`\\b${nm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(t || ""));
      const leaks = matcher(nameList(games.filter((x) => !isLocked(x))));
      const opts = (x) => ({ compact: true, simple: g.scoring === "simple", family: !!g.family, sealed: x.r.id !== req.user.id ? leaks : null });
      if (!started) {
        const html = cards.map((x) => identityCard(x.r.name, x.pr, { ...opts(x), preview: true, sealed: leaks })).join("");
        return `<h2>Scouting previews</h2><p class="muted small">Everyone's pick style, roasted, with no picks given away. Full scouting reports open to the group at the first kickoff${first ? `, <time data-ts="${first.kickoff}"></time>` : ""}. Anything about a game that hasn't started stays hidden until that game kicks off.</p>${html ? `<div class="idgrid">${html}</div>` : `<p class="muted">Previews show up here as people finish their picks.</p>`}`;
      }
      return cards.length ? `<h2>Scouting reports</h2><p class="muted small">Anything about a game that hasn't kicked off yet stays hidden until it does. Before then you see the no-spoilers preview.</p><div class="idgrid">${cards.map((x) => identityCard(x.r.name, x.pr, opts(x))).join("")}</div>` : "";
    })()}
    ${lockedHtml ? `<h2>Who picked what</h2><p class="muted small">Picks show once a game kicks off.</p>${lockedHtml}` : ""}` });
});

// ---------- Playoff bracket ----------
app.get("/g/:slug/bracket", needUser, (req, res) => {
  const g = loadGroup(req, res); if (!g) return;
  const cfp = poolGames().filter((x) => x.is_cfp);
  const roundOf = (x) => x.is_title ? 3 : /semifinal/i.test(x.name) ? 2 : /quarterfinal/i.test(x.name) ? 1 : 0;
  const rounds = [["First Round", []], ["Quarterfinals", []], ["Semifinals", []], ["Championship", []]];
  for (const x of cfp) rounds[roundOf(x)][1].push(x);
  const mine = userPicks(req.user.id);
  const members = db.prepare("SELECT COUNT(*) n FROM memberships WHERE group_id=?").get(g.id).n;
  const matchup = (x) => {
    const lockedNow = isLocked(x);
    const p = lockedNow ? gamePicks(g.id, x.id) : [];
    const pick = mine[x.id];
    const row = (side) => {
      const id = x[`${side}_id`];
      const n = p.filter((q) => q.team_id === id).length;
      const won = x.status === "post" && x.winner_id === id;
      const lost = x.status === "post" && x.winner_id && x.winner_id !== id;
      return `<div class="brow ${won ? "won" : ""} ${lost ? "lost" : ""} ${pick?.team_id === id && id ? "mine" : ""}" style="--tc:${esc(x[`${side}_color`] || "#5E574A")}">
        ${x[`${side}_logo`] ? `<img src="${esc(x[`${side}_logo`])}" alt="" loading="lazy">` : `<span class="nologo"></span>`}
        <span class="bt">${x[`${side}_rank`] ? `<sup>#${x[`${side}_rank`]}</sup>` : ""}${esc(x[`${side}_abbr`] || "TBD")}</span>
        ${lockedNow && id ? `<span class="bn" title="${esc(p.filter((q) => q.team_id === id).map((q) => q.name).join(", "))}">${n}/${members}</span>` : ""}
        ${x.status !== "pre" && x[`${side}_score`] != null ? `<b class="bs">${x[`${side}_score`]}</b>` : ""}
      </div>`;
    };
    const when = x.status === "pre" ? `<time data-ts="${x.kickoff}"></time>` : x.status === "in" ? `<span class="live">${esc(x.status_detail || "Live")}</span>` : esc(x.status_detail);
    return `<article class="bgame ${x.status === "in" ? "isLive" : ""}"><div class="bhead">${esc(x.name.replace(/^CFP (First Round|Quarterfinal|Semifinal|National Championship)\s*·?\s*/i, "") || x.name)}<span>${when}</span></div>
      ${row("away")}${row("home")}
      <div class="bfoot">${pick ? `Your pick: <b>${esc(pick.team_id === x.home_id ? x.home_abbr : x.away_abbr)}</b>` : x.home_id && x.away_id ? (lockedNow ? "No pick" : `<a href="/picks#g${esc(x.id)}">Make your pick</a>`) : "Waiting on an earlier game"}${lockedNow || !(x.home_id && x.away_id) ? "" : " · group picks show at kickoff"}</div></article>`;
  };
  page(res, { title: `${g.name} bracket`, user: req.user, wide: true, body: `${cfp.some((x) => x.status === "in") ? "<div data-live hidden></div>" : ""}
    <section class="ghero"><span class="kicker">College Football Playoff</span><h1>The bracket</h1><div class="meta"><a href="/g/${esc(g.slug)}">← ${esc(g.name)} standings</a></div></section>
    <p class="muted small">Numbers show how many of the ${members} in ${esc(g.name)} picked each team, once that game kicks off. Tap a number to see who.</p>
    <div class="bracket">${rounds.map(([label, list]) => `<section class="bcol"><h3>${label}</h3>${list.map(matchup).join("") || `<p class="muted small">Not set yet</p>`}</section>`).join("")}</div>` });
});

app.post("/g/:slug/join", needUser, (req, res) => res.redirect(`/g/${req.params.slug}`));

app.get("/g/:slug/settings", needUser, (req, res) => {
  const g = loadGroup(req, res); if (!g) return;
  if (!isCommish(req, g)) return res.redirect(`/g/${g.slug}`);
  const members = db.prepare("SELECT u.*, m.role FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.group_id=? ORDER BY u.name").all(g.id);
  page(res, { title: `${g.name} settings`, user: req.user, body: `<section class="panel"><h1>${esc(g.name)} settings</h1>
    <p>Invite link: <button class="btn ghost" data-copy="${esc(auth.baseUrl())}/join/${esc(g.invite_code)}">Copy</button>
    <form method="post" action="/g/${esc(g.slug)}/new-invite" class="inline"><button class="btn ghost">Make a new link (old one stops working)</button></form></p>
    <form method="post" class="stack">
      <label>Group name<input name="name" value="${esc(g.name)}" maxlength="40"></label>
      <label>Scoring<select name="scoring"><option value="confidence" ${g.scoring !== "simple" ? "selected" : ""}>Confidence points (rank your picks)</option><option value="simple" ${g.scoring === "simple" ? "selected" : ""}>1 point per correct pick (easy, good for kids)</option></select></label>
      <label><input type="checkbox" name="family" value="1" ${g.family ? "checked" : ""}> Family group (kids playing): family-style roasts that never mention Vegas, odds or betting</label>
      <label>Prize (optional)<input name="prize" value="${esc(g.prize)}" maxlength="80" placeholder="Winner picks the restaurant"></label>
      <label>Inside jokes for the roaster (optional)<textarea name="roast_context" maxlength="1000" rows="4" placeholder="Uncle Ray picks Georgia no matter what. Sarah has never watched a game.">${esc(g.roast_context)}</textarea></label>
      <button class="btn">Save</button></form>
    ${roastsEnabled() ? "" : `<p class="muted">Roasts are off on this server until an Anthropic API key is set.</p>`}
    <h2>Members (${members.length})</h2><ul class="members">${members.map((m) => `<li>${esc(m.name)} <span class="muted">${m.parent_id ? "kid player" : esc(m.email)}</span>
      ${req.user.is_admin ? `<button class="btn tiny ghost" data-copy="${esc(auth.loginLink(m))}">Copy login link</button>` : ""}</li>`).join("")}</ul>
    <h2>Delete this group</h2>
    <form method="post" action="/g/${esc(g.slug)}/delete" class="stack">
      <p class="muted">Removes the group, its leaderboard and its roasts for everyone. People keep their picks and their other groups. This can't be undone.</p>
      <label><input type="checkbox" name="confirm" value="yes" required> Yes, delete ${esc(g.name)}</label>
      <button class="btn ghost">Delete group</button></form></section>` });
});

app.post("/g/:slug/settings", needUser, (req, res) => {
  const g = loadGroup(req, res); if (!g) return;
  if (!isCommish(req, g)) return res.redirect(`/g/${g.slug}`);
  const scoring = req.body.scoring === "simple" ? "simple" : "confidence";
  db.prepare("UPDATE groups_ SET name=?, prize=?, roast_context=?, scoring=?, family=? WHERE id=?").run(
    String(req.body.name || g.name).slice(0, 40), String(req.body.prize || "").slice(0, 80), String(req.body.roast_context || "").slice(0, 1000), scoring, req.body.family === "1" ? 1 : 0, g.id);
  res.redirect(`/g/${g.slug}/settings?msg=saved`);
});

app.post("/g/:slug/delete", needUser, (req, res) => {
  const g = loadGroup(req, res); if (!g) return;
  if (!isCommish(req, g) || req.body.confirm !== "yes") return res.redirect(`/g/${g.slug}/settings`);
  db.transaction(() => {
    db.prepare("DELETE FROM roasts WHERE group_id=?").run(g.id);
    db.prepare("DELETE FROM memberships WHERE group_id=?").run(g.id);
    db.prepare("DELETE FROM kv WHERE k=?").run(`ranks:${g.id}`);
    db.prepare("DELETE FROM groups_ WHERE id=?").run(g.id);
  })();
  res.redirect("/?msg=deleted");
});

app.post("/g/:slug/new-invite", needUser, (req, res) => {
  const g = loadGroup(req, res); if (!g) return;
  if (isCommish(req, g)) db.prepare("UPDATE groups_ SET invite_code=? WHERE id=?").run(auth.token(9), g.id);
  res.redirect(`/g/${g.slug}/settings?msg=invite`);
});

// ---------- Admin ----------
app.get("/admin", needUser, (req, res) => {
  if (!req.user.is_admin) return res.redirect("/");
  const games = db.prepare("SELECT * FROM games ORDER BY kickoff").all();
  const users = db.prepare("SELECT COUNT(*) n FROM users").get().n;
  const people = db.prepare(`SELECT u.id, u.name, u.email, u.parent_id, u.late_until,
    (SELECT GROUP_CONCAT(g.name, ', ') FROM memberships m JOIN groups_ g ON g.id=m.group_id WHERE m.user_id=u.id) groups
    FROM users u ORDER BY u.name`).all();
  const allGroups = db.prepare("SELECT id, name FROM groups_ ORDER BY name").all();
  page(res, { title: "Admin", user: req.user, body: `<h1>Admin</h1>
    <section class="panel"><p>Last ESPN sync: <b>${esc(kv.get("last_sync") || "never")}</b> · ${users} players · roasts ${roastsEnabled() ? "on" : "off (no API key)"}</p>
    <form method="post" action="/admin/sync"><button class="btn">Sync with ESPN now</button></form></section>
    <section class="panel"><h2>Night-before reminder emails</h2>
      <p>${remindersOn() ? "<b>On.</b> Goes out around 7 PM Eastern to anyone with unpicked games before tomorrow night." : "<b>Off.</b> Nothing is sent until you turn it on."}</p>
      <form method="post" action="/admin/reminders"><button class="btn ghost" name="on" value="${remindersOn() ? "0" : "1"}">${remindersOn() ? "Turn off" : "Turn on"}</button></form>
      <p><a href="/admin/reminders/preview">Preview what would go out right now</a></p></section>
    <section class="panel" id="late"><h2>Players</h2>
      <p class="muted">Rename anyone, or add them to a group. Picks count in every group a person is in. <b>Late picks</b> is for someone who missed games but hasn't seen them. Opens every game they haven't picked, even ones that already finished, for 48 hours. Results are hidden on their picks page. Picks made before kickoff stay locked.</p>
      <table class="board"><tbody>${people.map((u) => {
        const on = u.late_until > Date.now();
        return `<tr><td><b>${esc(u.name)}</b>${u.parent_id ? ` <small class="muted">kid player</small>` : ""}<br><small class="muted">${u.parent_id ? "" : esc(u.email) + " · "}${esc(u.groups || "no groups")}</small>${on ? `<br><small>Open until <time data-ts="${u.late_until}"></time></small>` : ""}</td>
        <td><form method="post" action="/admin/member/${u.id}" class="inline"><select name="group" aria-label="Add to group">${allGroups.map((g) => `<option value="${g.id}">${esc(g.name)}</option>`).join("")}</select><button class="btn tiny ghost">Add to group</button></form></td>
        <td><form method="post" action="/admin/name/${u.id}" class="inline"><input name="name" value="${esc(u.name)}" maxlength="40" aria-label="Name"><button class="btn tiny ghost">Rename</button></form></td>
        <td><form method="post" action="/admin/late/${u.id}"><button class="btn tiny ${on ? "ghost" : ""}" name="on" value="${on ? "0" : "1"}">${on ? "Close" : "Open late picks"}</button></form></td></tr>`;
      }).join("")}</tbody></table></section>
    <h2>Games in the pool</h2><p class="muted">Drop a cancelled or postponed game. Dropping deletes everyone's pick on it.</p>
    <table class="board"><tbody>${games.map((g) => `<tr class="${g.excluded ? "busted" : ""}"><td><time data-ts="${g.kickoff}"></time></td>
      <td><b>${esc(g.name)}</b><br><small>${esc(g.away_abbr)} vs ${esc(g.home_abbr)} · ${esc(g.status_detail || g.status)}</small></td>
      <td><form method="post" action="/admin/games/${esc(g.id)}/${g.excluded ? "include" : "exclude"}"><button class="btn tiny ghost">${g.excluded ? "Put back" : "Drop"}</button></form></td></tr>`).join("")}</tbody></table>` });
});
app.post("/admin/games/:id/:action", needUser, (req, res) => {
  if (!req.user.is_admin) return res.sendStatus(403);
  const ex = req.params.action === "exclude" ? 1 : 0;
  db.transaction(() => {
    db.prepare("UPDATE games SET excluded=? WHERE id=?").run(ex, req.params.id);
    if (ex) db.prepare("DELETE FROM picks WHERE game_id=?").run(req.params.id);
  })();
  res.redirect("/admin?msg=excluded");
});
app.post("/admin/member/:id", needUser, (req, res) => {
  if (!req.user.is_admin) return res.sendStatus(403);
  const u = db.prepare("SELECT id FROM users WHERE id=?").get(Number(req.params.id));
  const g = db.prepare("SELECT id FROM groups_ WHERE id=?").get(Number(req.body.group));
  if (u && g) db.prepare("INSERT OR IGNORE INTO memberships(group_id,user_id) VALUES (?,?)").run(g.id, u.id);
  res.redirect("/admin?msg=saved#late");
});
app.post("/admin/name/:id", needUser, (req, res) => {
  if (!req.user.is_admin) return res.sendStatus(403);
  const n = String(req.body.name || "").trim().slice(0, 40);
  if (n) db.prepare("UPDATE users SET name=? WHERE id=?").run(n, Number(req.params.id));
  res.redirect("/admin?msg=saved#late");
});
app.post("/admin/late/:id", needUser, (req, res) => {
  if (!req.user.is_admin) return res.sendStatus(403);
  db.prepare("UPDATE users SET late_until=? WHERE id=?").run(req.body.on === "1" ? Date.now() + 48 * 3600e3 : 0, Number(req.params.id));
  res.redirect("/admin?msg=saved#late");
});
app.post("/admin/reminders", needUser, (req, res) => {
  if (!req.user.is_admin) return res.sendStatus(403);
  kv.set("reminders_on", req.body.on === "1" ? "1" : "0");
  res.redirect("/admin?msg=saved");
});
app.get("/admin/reminders/preview", needUser, (req, res) => {
  if (!req.user.is_admin) return res.redirect("/");
  // Preview "tonight at 7 PM" view: pretend it's now, or ?day=YYYY-MM-DD at 7 PM Eastern.
  const at = req.query.day ? Date.parse(`${req.query.day}T19:00:00-05:00`) : Date.now();
  const all = buildReminders(at);
  page(res, { title: "Reminder preview", user: req.user, body: `<h1>Reminder preview</h1><p class="muted">${all.length} email${all.length === 1 ? "" : "s"} would go out${req.query.day ? ` on ${esc(req.query.day)} at 7 PM` : " right now"}. Login links are hidden here.</p>
    ${all.map((m) => `<section class="panel"><p><b>To:</b> ${esc(m.user.name)}<br><b>Subject:</b> ${esc(m.subject)}</p><pre style="white-space:pre-wrap">${esc(m.text.replace(/\/k\/[\w-]+/g, "/k/•••"))}</pre></section>`).join("")}` });
});
app.post("/admin/sync", needUser, async (req, res) => {
  if (!req.user.is_admin) return res.sendStatus(403);
  await runSync();
  res.redirect("/admin?msg=synced");
});
// Uptime monitors hit this. 503 when the ESPN sync has gone quiet for 30+ minutes, so scores aren't silently stale.
app.get("/healthz", (_req, res) => {
  const games = poolGames(), now = Date.now();
  const lastSync = kv.get("last_sync");
  const stale = !lastSync || now - Date.parse(lastSync) > 30 * 60e3;
  // The deploy workflow checks this and holds off during games.
  const gameWindow = games.some((g) => g.status === "in" || (g.status === "pre" && g.kickoff - now < 60 * 60e3 && g.kickoff - now > -4 * 3600e3));
  res.status(stale ? 503 : 200).json({ ok: !stale, games: games.length, lastSync, stale, gameWindow });
});

// ---------- Sync loop ----------
export async function runSync() {
  try {
    const n = await syncFromEspn();
    kv.set("last_sync", new Date().toISOString());
    const finals = poolGames().filter((g) => g.status === "post" && g.winner_id).map((g) => g.id);
    const seen = new Set(JSON.parse(kv.get("roasted_finals") || "[]"));
    const fresh = finals.filter((id) => !seen.has(id));
    // Each group keeps a to-do list of finals it hasn't been roasted about, so a failed roast retries next sync.
    for (const group of db.prepare("SELECT * FROM groups_").all()) {
      const key = `roast_todo:${group.id}`;
      const todo = [...new Set([...JSON.parse(kv.get(key) || "[]"), ...fresh])].filter((id) => finals.includes(id));
      if (!todo.length) continue;
      kv.set(key, JSON.stringify(todo));
      try { await roastGroup(group, todo); kv.set(key, "[]"); }
      catch (e) { console.error("roast failed, will retry", group.slug, e.message); }
    }
    if (fresh.length) kv.set("roasted_finals", JSON.stringify(finals));
    catchUpPickRoasts();
    await maybeSendReminders().catch((e) => console.error("reminders", e.message));
    console.log(`sync ok: ${n} games, ${fresh.length} new finals`);
  } catch (e) {
    console.error("sync failed", e.message);
  }
}

function scheduleSync() {
  const now = Date.now();
  const busy = poolGames().some((g) => g.status === "in" || (g.status === "pre" && g.kickoff - now < 15 * 60e3 && g.kickoff - now > -3 * 3600e3));
  setTimeout(async () => { await runSync(); scheduleSync(); }, busy ? 2 * 60e3 : 10 * 60e3);
}

const PORT = Number(process.env.PORT || 3000);
if (process.env.NODE_ENV !== "test") {
  app.listen(PORT, () => console.log(`Bowl Pick 'Em on :${PORT}`));
  if (process.env.DISABLE_SYNC !== "true") runSync().then(scheduleSync);
  startBackups();
}
export { app };
