export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const ICON = {
  picks: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9"/></svg>',
  board: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 21V10M16 21V4M4 21v-6M20 21v-9"/></svg>',
  groups: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><circle cx="17" cy="9" r="2.5"/><path d="M2.5 20c1-3.5 3.6-5.5 6.5-5.5s5.5 2 6.5 5.5M15 14.5c2.5 0 4.6 1.6 5.5 4.5"/></svg>',
  me: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 5-6 8-6s6.5 2 8 6"/></svg>',
  bolt: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>',
  lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  flame: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c1 4 5 6 5 11a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-4-1-6 1-10z"/></svg>',
  crown: '<svg viewBox="0 0 28 22" aria-hidden="true"><path d="M2 20h24l2-14-7 5-7-9-7 9-7-5z"/></svg>',
  tomb: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 21V10a6 6 0 0 1 12 0v11z"/><path d="M4 21h16M12 9v6M9.5 11.5h5"/></svg>',
};
export { ICON };

function ring(done, total) {
  const c = 2 * Math.PI * 19, f = total ? (done / total) * c : 0;
  return `<svg class="ring" viewBox="0 0 46 46" aria-hidden="true"><circle cx="23" cy="23" r="19" class="track"/><circle cx="23" cy="23" r="19" class="fill" stroke-dasharray="${f.toFixed(1)} 200" transform="rotate(-90 23 23)"/></svg>`;
}

export function layout({ title, user, body, flash, banner, path, progress, boardHref }) {
  const tab = (href, icon, label, on) => `<a href="${href}" class="${on ? "on" : ""}">${ICON[icon]}<span>${label}</span></a>`;
  return `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)} · Bowl Madness</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Anton&family=Inter:wght@400;600;800;900&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/app.css?v=3">
<meta name="theme-color" content="#0A0F1F">
</head><body class="${user ? "authed" : ""}">
<header class="top">
  <a class="brand" href="/"><span>BOWL</span><span class="hot">MADNESS</span></a>
  ${user ? `<nav class="desk">
    <a href="/picks" class="${path?.startsWith("/picks") ? "on" : ""}">My Picks</a><a href="/" class="${path === "/" || path?.startsWith("/g/") ? "on" : ""}">Groups</a>${user.is_admin ? `<a href="/admin">Admin</a>` : ""}<a href="/me">${esc(user.name)}</a></nav>
    ${progress ? `<a class="prog" href="/picks" aria-label="${progress.done} of ${progress.total} picked"><span class="pnum"><span><b class="pdone">${progress.done}</b><small>/${progress.total}</small></span><em>PICKED</em></span>${ring(progress.done, progress.total)}</a>` : ""}` : ""}
</header>
${banner ? `<a class="ticker" href="/picks"><b>NEXT LOCK</b><span><time data-rel="${banner.next}"></time> · ${banner.count} unpicked${path?.startsWith("/picks") ? "" : " · Pick now →"}</span></a>` : ""}
${flash ? `<div class="flash" role="status">${esc(flash)}</div>` : ""}
<main>${body}</main>
<footer>Picks lock at kickoff. No money, just bragging rights.</footer>
${user ? `<nav class="tabs">${tab("/picks", "picks", "Picks", path?.startsWith("/picks"))}${tab(boardHref || "/", "board", "Board", path?.startsWith("/g/"))}${tab("/", "groups", "Groups", path === "/")}${tab("/me", "me", "Me", path === "/me")}</nav>` : ""}
<script src="/app.js?v=3" defer></script>
</body></html>`;
}

// Pick readable text for a team color.
function ink(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return "#fff";
  const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 165 ? "#0A0F1F" : "#fff";
}

function teamSlab(g, side, pick, locked, fav) {
  const id = g[`${side}_id`];
  const color = g[`${side}_color`] || "#33405f";
  const chosen = !!pick && pick.team_id === id;
  const won = g.status === "post" && g.winner_id === id;
  const score = g[`${side}_score`];
  const tag = chosen ? (fav && fav !== id ? `<span class="tag upset">UPSET PICK</span>` : `<span class="tag">YOUR PICK</span>`) : won ? `<span class="tag win">WINNER</span>` : "";
  const rank = g[`${side}_rank`];
  return `<button type="button" class="slab ${side} ${chosen ? "chosen" : ""} ${pick && !chosen ? "dim" : ""} ${won ? "won" : ""}"
    style="--tc:${esc(color)};--ink:${ink(color)}" data-game="${esc(g.id)}" data-team="${esc(id || "")}" ${locked || !id ? "disabled" : ""}
    aria-pressed="${chosen}" aria-label="Pick ${esc(g[`${side}_name`] || "TBD")}">
    ${g[`${side}_logo`] ? `<img class="logo" src="${esc(g[`${side}_logo`])}" alt="" loading="lazy">` : ""}
    <span class="txt">${tag}
      <span class="abbr">${rank ? `<sup>${rank}</sup>` : ""}${esc(g[`${side}_abbr`] || "TBD")}</span>
      <span class="nm">${esc(g[`${side}_name`] || "To be decided")}${g[`${side}_record`] ? ` · ${esc(g[`${side}_record`])}` : ""}</span></span>
    ${score != null && g.status !== "pre" ? `<span class="score">${score}</span>` : ""}
  </button>`;
}

export function gameCard(g, pick, n, locked, fav, simple = false) {
  const result = g.status === "post" && pick ? (pick.team_id === g.winner_id ? "right" : "wrong") : "";
  const opts = Array.from({ length: n }, (_, i) => n - i).map((v) => `<option value="${v}" ${pick?.confidence === v ? "selected" : ""}>${v}</option>`).join("");
  const when = g.status === "pre" ? `<time data-ts="${g.kickoff}"></time>` : esc(g.status_detail);
  const tbd = !g.home_id || !g.away_id;
  let foot;
  if (locked) {
    foot = `<span class="line">${ICON.lock}${g.status === "post" ? "Final" : g.status === "in" ? "Live" : "Locked"}</span>
      <span class="res ${result}">${pick ? (simple ? (result === "right" ? "RIGHT!" : result === "wrong" ? "MISSED" : "PICKED") : result === "right" ? `+${pick.confidence} PTS` : result === "wrong" ? `0 of ${pick.confidence}` : `${pick.confidence} PTS ON IT`) : "NO PICK"}</span>`;
  } else if (tbd) {
    foot = `<span class="line gold">Opponent decided by an earlier playoff game</span>`;
  } else if (simple) {
    foot = `<span class="line">${g.spread ? `Line: ${esc(g.spread)}` : ""}</span><span class="line ${pick ? "gold" : ""}">${pick ? "Picked ✓" : "Tap a team"}</span>`;
  } else {
    foot = `<span class="line ${pick && fav && pick.team_id !== fav ? "hot" : ""}">${g.spread ? (pick && fav && pick.team_id !== fav ? `Vegas says ${esc(g.spread.replace(/\s*-/, " by "))}` : `Line: ${esc(g.spread)}`) : "No line yet"}</span>
      <span class="conf ${pick ? "" : "off"}"><button type="button" data-step="-1" data-g="${esc(g.id)}" aria-label="Less confident" ${pick ? "" : "disabled"}>−</button>
      <label class="chip"><span class="sr">Confidence</span><select data-conf="${esc(g.id)}" ${pick ? "" : "disabled"}>${pick ? "" : `<option>–</option>`}${opts}</select></label>
      <button type="button" data-step="1" data-g="${esc(g.id)}" aria-label="More confident" ${pick ? "" : "disabled"}>+</button></span>`;
  }
  return `<article class="game ${g.is_cfp ? "cfp" : ""} ${locked ? "locked" : ""} ${result} ${pick ? "picked" : ""}" id="g${esc(g.id)}">
  <div class="ghead"><span class="bowl">${esc(g.name)}</span><span class="when">${when}${g.tv ? ` · ${esc(g.tv)}` : ""}</span></div>
  <div class="matchup">${teamSlab(g, "away", pick, locked, fav)}<span class="vs"><i>VS</i></span>${teamSlab(g, "home", pick, locked, fav)}</div>
  <div class="gfoot">${foot}</div>
</article>`;
}

const STYLE = { chalk: ["#4a9eff", "Chalk"], chaos: ["#FF5A1F", "Chaos"], balanced: ["#2FD47A", "Balanced"], homer: ["#B47CFF", "Homer"], cinderella: ["#FFC23D", "Cinderella"] };
export function identityCard(name, pr, { compact = false } = {}) {
  let c = null;
  try { c = pr?.card ? JSON.parse(pr.card) : null; } catch { c = null; }
  if (!c) return pr ? `<p class="roastline">${esc(pr.text)}</p>` : "";
  const [color, label] = STYLE[c.style] || STYLE.balanced;
  const meter = (v, l) => `<div class="meter"><span>${l}</span><i>${[1, 2, 3, 4, 5].map((n) => `<b class="${n <= v ? "on" : ""}"></b>`).join("")}</i></div>`;
  return `<article class="idcard ${compact ? "compact" : ""}" style="--sc:${color}">
    <div class="idtop"><span class="idname">${esc(name)}</span><span class="idstyle">${label}</span></div>
    <h3 class="idtitle">${esc(c.title)}</h3>
    <p class="idroast">${esc(c.roast)}</p>
    ${compact ? "" : `<div class="meters">${meter(c.boldness, "BOLDNESS")}${meter(c.discipline, "DISCIPLINE")}</div>
    <p class="idsig"><b>SIGNATURE PICK</b>${esc(c.signature_pick)}</p>
    <p class="idif"><b>IF THIS HITS</b>${esc(c.if_this_hits)}</p>`}
  </article>`;
}
