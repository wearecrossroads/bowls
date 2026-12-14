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

const BALL = '<svg class="ball" viewBox="0 0 22 14" aria-hidden="true"><ellipse cx="11" cy="7" rx="10" ry="6"/><path d="M7 7h8M9 5.5v3M11 5.5v3M13 5.5v3"/></svg>';

export function layout({ title, user, body, flash, banner, path, progress, boardHref, wide }) {
  const tab = (href, icon, label, on) => `<a href="${href}" class="${on ? "on" : ""}">${ICON[icon]}<span>${label}</span></a>`;
  const pct = progress?.total ? Math.round((progress.done / progress.total) * 100) : 0;
  return `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)} · Bowl Madness</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Big+Shoulders+Display:wght@700;800;900&family=Barlow:wght@400;500;600;700;800&family=IBM+Plex+Mono:wght@500;600&family=Source+Serif+4:ital,opsz,wght@1,8..60,500;1,8..60,600&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/app.css?v=4">
<meta name="theme-color" content="#F1EADB">
</head><body class="${user ? "authed" : ""}">
<header class="top"><div class="mast">
  <a class="brand" href="/"><span class="b1">Bowl</span>${BALL}<span class="b2">Madness</span></a>
  <span class="edition">2026–27 Bowl Season</span>
  ${user ? `<nav class="desk">
    <a href="/picks" class="${path?.startsWith("/picks") ? "on" : ""}">My Picks</a><a href="/" class="${path === "/" || path?.startsWith("/g/") ? "on" : ""}">Groups</a>${user.is_admin ? `<a href="/admin" class="${path?.startsWith("/admin") ? "on" : ""}">Admin</a>` : ""}<a href="/me" class="${path === "/me" ? "on" : ""}">${esc(user.name)}</a></nav>
    ${progress ? `<a class="prog" href="/picks" aria-label="${progress.done} of ${progress.total} picked" data-total="${progress.total}"><b class="pdone">${progress.done}</b><small>/${progress.total} picked</small><i style="--p:${pct}%"></i></a>` : ""}` : ""}
</div></header>
${banner ? `<a class="ticker" href="/picks"><b>NEXT LOCK</b><span><time data-rel="${banner.next}"></time> · ${banner.count} unpicked</span>${path?.startsWith("/picks") ? "" : `<span class="go">Pick now</span>`}</a>` : ""}
${flash ? `<div class="flash" role="status">${esc(flash)}</div>` : ""}
<main class="${wide ? "wide" : ""}">${body}</main>
<footer>Picks lock at kickoff</footer>
${user ? `<nav class="tabs">${tab("/picks", "picks", "Picks", path?.startsWith("/picks"))}${tab(boardHref || "/", "board", "Board", path?.startsWith("/g/"))}${tab("/", "groups", "Groups", path === "/")}${tab("/me", "me", "Me", path === "/me")}</nav>` : ""}
<script src="/app.js?v=4" defer></script>
</body></html>`;
}

// Pick readable text for a team color.
function ink(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return "#fff";
  const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 165 ? "#17150F" : "#fff";
}

function teamSlab(g, side, pick, locked, fav) {
  const id = g[`${side}_id`];
  const color = g[`${side}_color`] || "#5E574A";
  const chosen = !!pick && pick.team_id === id;
  const won = g.status === "post" && g.winner_id === id;
  const score = g[`${side}_score`];
  const dog = !!(fav && id && fav !== id);
  const rank = g[`${side}_rank`];
  return `<button type="button" class="slab ${side} ${chosen ? "chosen" : ""} ${pick && !chosen ? "dim" : ""} ${won ? "won" : ""} ${dog ? "underdog" : ""}"
    style="--tc:${esc(color)};--on:${ink(color)}" data-game="${esc(g.id)}" data-team="${esc(id || "")}" ${locked || !id ? "disabled" : ""}
    aria-pressed="${chosen}" aria-label="Pick ${esc(g[`${side}_name`] || "TBD")}">
    ${g[`${side}_logo`] ? `<img class="logo" src="${esc(g[`${side}_logo`])}" alt="" loading="lazy">` : ""}
    <span class="txt"><span class="abbr">${rank ? `<sup>#${rank}</sup>` : ""}${esc(g[`${side}_abbr`] || "TBD")}</span>
      <span class="nm">${esc(g[`${side}_name`] || "To be decided")}${g[`${side}_record`] ? ` <em>${esc(g[`${side}_record`])}</em>` : ""}</span></span>
    <span class="stamp" aria-hidden="true">${dog ? "Upset!" : "My pick"}</span>
    ${score != null && g.status !== "pre" ? `<span class="score">${score}</span>` : ""}
  </button>`;
}

const minus = (s) => String(s).replace(/-(?=\d)/, "\u2212");
export function gameCard(g, pick, n, locked, fav, simple = false, kid = false) {
  const result = g.status === "post" && pick ? (pick.team_id === g.winner_id ? "right" : "wrong") : "";
  const opts = Array.from({ length: n }, (_, i) => n - i).map((v) => `<option value="${v}" ${pick?.confidence === v ? "selected" : ""}>${v}</option>`).join("");
  const when = g.status === "pre" ? `<time data-ts="${g.kickoff}"></time>` : g.status === "in" ? `<span class="live">${esc(g.status_detail || "Live")}</span>` : esc(g.status_detail);
  const tbd = !g.home_id || !g.away_id;
  let foot;
  if (locked) {
    foot = `<span class="line">${ICON.lock}${g.status === "post" ? "Final" : g.status === "in" ? "Live" : "Locked"}</span>
      <span class="res ${result}">${pick ? (simple ? (result === "right" ? "RIGHT!" : result === "wrong" ? "MISSED" : "PICKED") : result === "right" ? `+${pick.confidence} PTS` : result === "wrong" ? `0 of ${pick.confidence}` : `${pick.confidence} PTS ON IT`) : "NO PICK"}</span>`;
  } else if (tbd) {
    foot = `<span class="line gold">Opponent decided by an earlier playoff game</span>`;
  } else if (simple) {
    foot = `<span class="line">${g.spread && !kid ? `Line ${esc(minus(g.spread))}` : ""}</span><span class="line ${pick ? "gold" : ""}">${pick ? "Picked ✓" : "Tap a team"}</span>`;
  } else {
    foot = `<span class="line ${pick && fav && pick.team_id !== fav ? "hot" : ""}">${g.spread ? (pick && fav && pick.team_id !== fav ? `Vegas says ${esc(g.spread.replace(/\s*-/, " by "))}` : `Line ${esc(minus(g.spread))}`) : "No line yet"}</span>
      <span class="conf ${pick ? "" : "off"}"><span class="lbl">Conf.<br>pts</span><button type="button" data-step="-1" data-g="${esc(g.id)}" aria-label="Less confident" ${pick ? "" : "disabled"}>−</button>
      <label class="chip"><span class="sr">Confidence</span><select data-conf="${esc(g.id)}" ${pick ? "" : "disabled"}>${pick ? "" : `<option>–</option>`}${opts}</select></label>
      <button type="button" data-step="1" data-g="${esc(g.id)}" aria-label="More confident" ${pick ? "" : "disabled"}>+</button></span>`;
  }
  return `<article class="game ${g.is_cfp ? "cfp" : ""} ${locked ? "locked" : ""} ${result} ${pick ? "picked" : ""}" id="g${esc(g.id)}">
  <div class="ghead"><span class="bowl">${esc(g.name)}</span><span class="when">${when}${g.tv ? ` · ${esc(g.tv)}` : ""}</span></div>
  <div class="matchup">${teamSlab(g, "away", pick, locked, fav)}<span class="vs">vs</span>${teamSlab(g, "home", pick, locked, fav)}</div>
  <div class="gfoot">${foot}</div>
</article>`;
}

const STYLE = { chalk: ["#2F62C9", "Chalk"], chaos: ["#D23A1E", "Chaos"], balanced: ["#1D7A43", "Balanced"], homer: ["#6E3BB5", "Homer"], cinderella: ["#C98A00", "Cinderella"] };
// simple: shown where confidence doesn't count (a 1-point group, or a player only in those).
export function identityCard(name, pr, { compact = false, simple = false, family = false, sealed = null, preview = false } = {}) {
  let c = null;
  try { c = pr?.card ? JSON.parse(pr.card) : null; } catch { c = null; }
  if (!c) return pr ? `<p class="roastline">${esc(pr.text)}</p>` : "";
  const [color, baseLabel] = STYLE[c.style] || STYLE.balanced;
  const label = family || c.family_only ? ({ chalk: "Safe Picks", chaos: "Upset Hunter" }[c.style] || baseLabel) : baseLabel;
  const meter = (v, l) => `<div class="meter"><span>${l}</span><i>${[1, 2, 3, 4, 5].map((n) => `<b class="${n <= v ? "on" : ""}"></b>`).join("")}</i></div>`;
  let roast = family && c.roast_family ? c.roast_family : simple && c.roast_plain ? c.roast_plain : c.roast;
  let title = c.title;
  // Preview mode (before kickoff), or a report that would give away an open pick: show the no-spoilers teaser.
  if (preview || sealed?.(roast)) { if (c.preview) { roast = c.preview; title = c.preview_title || title; } else if (preview) return ""; }
  if (sealed?.(title)) title = c.preview_title && !sealed(c.preview_title) ? c.preview_title : "Sealed until kickoff";
  const isSealed = !!(sealed?.(title) || sealed?.(roast));
  // Data for the share image (drawn in the browser). Sealed cards can't be shared until they open.
  const share = isSealed ? "" : `<button type="button" class="idshare" data-share data-name="${esc(name)}" data-title="${esc(title)}" data-roast="${esc(roast)}" data-label="${esc(label)}" data-color="${color}" data-sig="${sealed?.(c.signature_pick) ? "" : esc(c.signature_pick || "")}" data-if="${sealed?.(c.if_this_hits) ? "" : esc(c.if_this_hits || "")}">Share</button>`;
  return `<article class="idcard ${compact ? "compact" : ""}" style="--sc:${color}">
    <div class="idtop"><span class="idname">Scouting report · ${esc(name)}</span><span class="idstyle">${label}</span></div>
    <h3 class="idtitle">${esc(title)}</h3>
    <p class="idroast">${sealed?.(roast) ? `<i>This report names games that haven't kicked off yet. It opens once they do.</i>` : esc(roast)}</p>
    ${preview ? `<p class="muted small">Preview. No picks shown until kickoff.</p>` : ""}
    ${compact ? "" : `<div class="meters">${meter(c.boldness, "BOLDNESS")}${meter(c.discipline, simple || family || c.simple_only || c.family_only ? "PICKS LIKE THE EXPERTS" : "DISCIPLINE")}</div>
    <p class="idsig"><b>SIGNATURE PICK</b>${esc(c.signature_pick)}</p>
    <p class="idif"><b>IF THIS HITS</b>${esc(c.if_this_hits)}</p>`}
    ${share}
  </article>`;
}
