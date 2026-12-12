export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function layout({ title, user, body, flash, banner, path }) {
  return `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Bowl Pick 'Em</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Inter:wght@400;600;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/app.css">
<meta name="theme-color" content="#0b1426">
</head><body>
<header class="top">
  <a class="brand" href="/"><span class="ball">🏈</span> BOWL <em>MADNESS</em></a>
  ${user ? `<nav><a href="/picks">My Picks</a><a href="/">Groups</a>${user.is_admin ? `<a href="/admin">Admin</a>` : ""}<a href="/me">${esc(user.name)}</a></nav>` : ""}
</header>
${flash ? `<div class="flash" role="status">${esc(flash)}</div>` : ""}
${banner && path !== "/picks" ? `<a class="banner" href="/picks">⏰ ${banner.count} unpicked game${banner.count > 1 ? "s" : ""} · next one locks <time data-rel="${banner.next}"></time> → Pick now</a>` : ""}
${banner && path === "/picks" ? `<div class="banner">⏰ ${banner.count} unpicked · next one locks <time data-rel="${banner.next}"></time></div>` : ""}
<main>${body}</main>
<footer>Picks lock at kickoff. Roasts by Claude. No money, just bragging rights.</footer>
<script src="/app.js" defer></script>
</body></html>`;
}

const rankTag = (r) => (r ? `<span class="rank">${r}</span>` : "");

function teamBtn(g, side, pick, locked) {
  const id = g[`${side}_id`];
  const chosen = pick?.team_id && pick.team_id === id;
  const won = g.status === "post" && g.winner_id === id;
  const score = g[`${side}_score`];
  return `<button class="team ${chosen ? "chosen" : ""} ${won ? "won" : ""}" style="--tc:${esc(g[`${side}_color`])}"
    data-game="${esc(g.id)}" data-team="${esc(id || "")}" ${locked || !id ? "disabled" : ""}>
    ${g[`${side}_logo`] ? `<img src="${esc(g[`${side}_logo`])}" alt="" loading="lazy">` : `<span class="nologo"></span>`}
    <span class="tname">${rankTag(g[`${side}_rank`])}${esc(g[`${side}_name`] || "TBD")}</span>
    <span class="rec">${esc(g[`${side}_record`] || "")}</span>
    ${score != null && g.status !== "pre" ? `<span class="score">${score}</span>` : ""}
  </button>`;
}

export function gameCard(g, pick, n, locked) {
  const result = g.status === "post" && pick ? (pick.team_id === g.winner_id ? "right" : "wrong") : "";
  const opts = Array.from({ length: n }, (_, i) => n - i)
    .map((v) => `<option value="${v}" ${pick?.confidence === v ? "selected" : ""}>${v}</option>`).join("");
  return `<article class="game ${g.is_cfp ? "cfp" : ""} ${locked ? "locked" : ""} ${result}" id="g${esc(g.id)}">
  <div class="ghead">
    <span class="bowl">${g.is_cfp ? `<b class="tag">CFP</b>` : ""}${esc(g.name)}</span>
    <span class="when">${g.status === "pre" ? `<time data-ts="${g.kickoff}"></time>` : esc(g.status_detail)}${g.tv ? ` · ${esc(g.tv)}` : ""}</span>
  </div>
  <div class="matchup">${teamBtn(g, "away", pick, locked)}<span class="vs">vs</span>${teamBtn(g, "home", pick, locked)}</div>
  <div class="gfoot">
    <span class="line">${g.spread ? `Line: ${esc(g.spread)}` : ""}</span>
    ${locked
      ? `<span class="conf-locked">${pick ? `🔒 ${pick.confidence} pts` : "🔒 No pick"}${result === "right" ? " ✅" : result === "wrong" ? " ❌" : ""}</span>`
      : `<label class="conf">Confidence <select data-conf="${esc(g.id)}" ${pick ? "" : "disabled"}>${opts}</select></label>`}
  </div>
</article>`;
}
